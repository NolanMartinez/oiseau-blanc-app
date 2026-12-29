//! Façade matérielle : aiguille chaque opération vers le simulateur (mode Sim)
//! ou le port série réel (mode Real), selon la configuration des Liaisons.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{AppHandle, Emitter};

use super::{
    frame, mdb, midalite, mock::MockHardware, serial, DoorState, HardwareController, LockerEvent,
    Mode, PaymentEvent, PaymentOutcome, PaymentResult, SerialConfig, TpeStatus, EVENT_LOCKER,
    EVENT_PAYMENT,
};

#[derive(Default)]
struct DeviceConfig {
    mode: Mode,
    serial: SerialConfig,
}

/// Contrôle d'accès série par carte (A..E) : un verrou pour sérialiser l'accès au
/// port + un drapeau d'interruption pour couper un maintien en cours (« Tout
/// fermer » ou ouverture d'un autre casier) sans attendre la fin du hold.
#[derive(Default)]
struct BoardCtl {
    lock: Mutex<()>,
    interrupt: AtomicBool,
}

pub struct Device {
    mock: MockHardware,
    cfg: Mutex<DeviceConfig>,
    payment_cancel: Arc<AtomicBool>,
    // Vrai pendant qu'un paiement occupe COM2 → le diagnostic TPE ne tente pas
    // d'ouvrir le port (il le trouverait occupé et croirait le TPE en panne).
    payment_active: Arc<AtomicBool>,
    // Génération de config : incrémentée à chaque set_config. Le gardien TPE
    // capture sa génération et s'arrête dès qu'une nouvelle config est poussée
    // (évite d'empiler plusieurs gardiens sur COM2).
    hw_gen: Arc<AtomicU64>,
    boards: Mutex<HashMap<String, Arc<BoardCtl>>>,
}

impl Device {
    pub fn new() -> Self {
        Self {
            mock: MockHardware::new(),
            cfg: Mutex::new(DeviceConfig::default()),
            payment_cancel: Arc::new(AtomicBool::new(false)),
            payment_active: Arc::new(AtomicBool::new(false)),
            hw_gen: Arc::new(AtomicU64::new(0)),
            boards: Mutex::new(HashMap::new()),
        }
    }

    fn board_ctl(&self, board: &str) -> Arc<BoardCtl> {
        self.boards
            .lock()
            .unwrap()
            .entry(board.to_string())
            .or_insert_with(|| Arc::new(BoardCtl::default()))
            .clone()
    }

    /// Met à jour le mode + la config série (appelé par le frontend au démarrage
    /// et à chaque modification de la page Liaisons).
    pub fn set_config(&self, mode: Mode, serial: SerialConfig) {
        // Nouvelle config → nouvelle génération : les anciens gardiens s'arrêtent.
        let gen = self.hw_gen.fetch_add(1, Ordering::SeqCst) + 1;

        // Mode réel + port paiement (hors test) : on lance un GARDIEN TPE en tâche
        // de fond. Il initialise le lecteur au démarrage (sortie de bootloader +
        // activation), puis vérifie/répare le TPE en continu — comme le thread de
        // polling de Brina. C'est ce qui garantit qu'après un redémarrage à froid
        // le TPE revient tout seul, sans lancer Brina.
        if mode == Mode::Real && !serial.payment_test && !serial.payment_com.trim().is_empty() {
            let port = serial.payment_com.clone();
            let baud = serial.payment_baud;
            let hw_gen = self.hw_gen.clone();
            let payment_active = self.payment_active.clone();
            std::thread::spawn(move || {
                // Init patiente au démarrage (la carte peut mettre du temps à être
                // prête / sortir du bootloader).
                mdb::enable_reader(&port, baud);
                // Surveillance continue : tant que cette génération est la config
                // active, on revérifie toutes les ~5 min et on répare si le TPE ne
                // répond pas (carte retombée en bootloader, etc.). 5 min suffit :
                // le bootloader n'arrive qu'au démarrage (déjà géré par l'init) et
                // chaque paiement refait une vérif instantanée. On saute la vérif
                // pendant un paiement (COM2 occupé). On teste la génération chaque
                // seconde pour s'arrêter vite si la config change.
                loop {
                    for _ in 0..300 {
                        std::thread::sleep(Duration::from_secs(1));
                        if hw_gen.load(Ordering::SeqCst) != gen {
                            return; // config changée → ce gardien s'arrête
                        }
                    }
                    if payment_active.load(Ordering::SeqCst) {
                        continue;
                    }
                    let (ok, _) = mdb::check_reader(&port, baud);
                    if !ok {
                        mdb::ensure_firmware(&port, baud, 10);
                    }
                }
            });
        }

        let mut c = self.cfg.lock().unwrap();
        c.mode = mode;
        c.serial = serial;
    }

    fn snapshot(&self) -> (Mode, SerialConfig) {
        let c = self.cfg.lock().unwrap();
        (c.mode, c.serial.clone())
    }

    fn emit(app: &AppHandle, board: &str, box_number: u32, phase: &str, message: Option<&str>) {
        let _ = app.emit(
            EVENT_LOCKER,
            LockerEvent {
                board: board.to_string(),
                box_number,
                phase: phase.to_string(),
                message: message.map(|m| m.to_string()),
            },
        );
    }

    /// Envoie une trame déjà encodée sur la carte (mode Real).
    async fn send(cfg: &SerialConfig, board: &str, bytes: Vec<u8>) -> Result<(), String> {
        let link = Self::link_for(cfg, board)?;
        tauri::async_runtime::spawn_blocking(move || serial::send_frame(&link, &bytes))
            .await
            .map_err(|e| e.to_string())?
    }

    /// Récupère le branchement d'une carte (et vérifie qu'elle est activée).
    fn link_for(cfg: &SerialConfig, board: &str) -> Result<super::BoardLink, String> {
        let link = cfg
            .boards
            .get(board)
            .cloned()
            .ok_or_else(|| format!("Carte {board} non configurée"))?;
        if !link.enabled {
            return Err(format!("Carte {board} désactivée"));
        }
        Ok(link)
    }

    /// Ouvre **un** casier précis (1..32) via le pilote MidaLite réel.
    pub async fn open_locker(&self, app: &AppHandle, board: String, box_number: u32) -> Result<(), String> {
        let (mode, cfg) = self.snapshot();
        if mode == Mode::Sim {
            return self.mock.open_locker(app, board, box_number).await;
        }
        let link = Self::link_for(&cfg, &board)?;
        let hold = cfg.open_hold_secs;
        let ctl = self.board_ctl(&board);
        Self::emit(app, &board, box_number, "opening", None);
        let res = tauri::async_runtime::spawn_blocking(move || {
            // Coupe un éventuel maintien en cours sur cette carte, prend le port,
            // puis lance l'ouverture (interruptible).
            ctl.interrupt.store(true, Ordering::SeqCst);
            let _guard = ctl.lock.lock().unwrap();
            ctl.interrupt.store(false, Ordering::SeqCst);
            midalite::open_box(&link.com_port, link.baud, box_number, hold, &ctl.interrupt)
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
        if let Err(e) = res {
            Self::emit(app, &board, box_number, "error", Some(&e));
            return Err(e);
        }
        Self::emit(app, &board, box_number, "open", None);
        Ok(())
    }

    pub async fn close_all(&self, app: &AppHandle, board: String) -> Result<(), String> {
        let (mode, cfg) = self.snapshot();
        if mode == Mode::Sim {
            return self.mock.close_all(app, board).await;
        }
        let link = Self::link_for(&cfg, &board)?;
        let ctl = self.board_ctl(&board);
        tauri::async_runtime::spawn_blocking(move || {
            // Interrompt tout maintien en cours, prend le port, relâche tout.
            ctl.interrupt.store(true, Ordering::SeqCst);
            let _guard = ctl.lock.lock().unwrap();
            ctl.interrupt.store(false, Ordering::SeqCst);
            midalite::close_all(&link.com_port, link.baud)
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r)?;
        Self::emit(app, &board, 0, "closed", Some("Tous les casiers relâchés"));
        Ok(())
    }

    pub async fn clear_error(&self, app: &AppHandle, board: String) -> Result<(), String> {
        let (mode, cfg) = self.snapshot();
        if mode == Mode::Sim {
            return self.mock.clear_error(app, board).await;
        }
        if cfg.frame_clear.trim().is_empty() {
            Self::emit(app, &board, 0, "closed", Some("Aucune trame Clear configurée"));
            return Ok(());
        }
        let bytes = frame::encode(&cfg.frame_clear, frame::board_index(&board), 0)?;
        Self::send(&cfg, &board, bytes).await?;
        Self::emit(app, &board, 0, "closed", Some("Erreurs acquittées"));
        Ok(())
    }

    pub async fn defrost(&self, app: &AppHandle, board: String) -> Result<(), String> {
        let (mode, cfg) = self.snapshot();
        if mode == Mode::Sim {
            Self::emit(app, &board, 0, "closed", Some("Dégivrage lancé (simulé)"));
            return Ok(());
        }
        if cfg.frame_defrost.trim().is_empty() {
            Self::emit(app, &board, 0, "closed", Some("Aucune trame de dégivrage configurée"));
            return Ok(());
        }
        let bytes = frame::encode(&cfg.frame_defrost, frame::board_index(&board), 0)?;
        Self::send(&cfg, &board, bytes).await?;
        Self::emit(app, &board, 0, "closed", Some("Dégivrage lancé"));
        Ok(())
    }

    // Porte : réelle (canal sonde MIDA) en mode Real, sinon simulée.
    pub async fn door_state(&self, board: String) -> DoorState {
        let (mode, cfg) = self.snapshot();
        if mode == Mode::Real {
            if let Ok(link) = Self::link_for(&cfg, &board) {
                let r = tauri::async_runtime::spawn_blocking(move || {
                    midalite::any_door_open(&link.com_port, link.baud)
                })
                .await;
                return match r {
                    Ok(Ok(true)) => DoorState::Open,
                    Ok(Ok(false)) => DoorState::Closed,
                    _ => DoorState::Unknown,
                };
            }
        }
        self.mock.door_state(board).await
    }

    // Température : sonde NTC réelle en mode Real. En cas d'échec de lecture, on
    // NE retombe PAS sur une valeur simulée — traçabilité HACCP : jamais de faux
    // relevé. On renvoie une erreur ; le frontend l'affiche et n'historise rien.
    pub async fn read_temperature(&self, board: String) -> Result<f32, String> {
        let (mode, cfg) = self.snapshot();
        if mode == Mode::Real {
            let link = Self::link_for(&cfg, &board)?;
            return tauri::async_runtime::spawn_blocking(move || {
                midalite::read_temperature(&link.com_port, link.baud)
            })
            .await
            .map_err(|e| e.to_string())?;
        }
        // Mode Sim : valeur simulée (le serveur ne l'historise jamais).
        Ok(self.mock.read_temperature(board).await)
    }
    // Paiement : carte MDB réelle en mode Real (si un port paiement est configuré),
    // sinon simulé.
    pub async fn request_payment(&self, app: &AppHandle, amount_cents: u32) -> PaymentResult {
        let (mode, cfg) = self.snapshot();
        // Mode test : paiement simulé accepté, sans toucher au lecteur ni débiter.
        if cfg.payment_test {
            return self.mock.request_payment(app, amount_cents).await;
        }
        if mode == Mode::Real && !cfg.payment_com.trim().is_empty() {
            self.payment_cancel.store(false, Ordering::SeqCst);
            self.payment_active.store(true, Ordering::SeqCst);
            let app2 = app.clone();
            let cancel = self.payment_cancel.clone();
            let active = self.payment_active.clone();
            let port = cfg.payment_com.clone();
            let baud = cfg.payment_baud;
            let outcome = tauri::async_runtime::spawn_blocking(move || {
                let r = mdb::run_payment(&port, baud, amount_cents, &cancel, |phase| {
                    let _ = app2.emit(
                        EVENT_PAYMENT,
                        PaymentEvent { phase: phase.to_string(), amount_cents },
                    );
                });
                active.store(false, Ordering::SeqCst);
                r
            })
            .await
            .unwrap_or_else(|_| {
                self.payment_active.store(false, Ordering::SeqCst);
                PaymentOutcome::Timeout
            });
            return PaymentResult { outcome };
        }
        self.mock.request_payment(app, amount_cents).await
    }
    pub async fn cancel_payment(&self) {
        self.payment_cancel.store(true, Ordering::SeqCst);
        self.mock.cancel_payment().await
    }

    /// Diagnostic du TPE (terminal de paiement) : vérifie que le lecteur répond,
    /// sans lancer de paiement. Sert à la page de contrôle et à la remontée
    /// serveur (visible à distance depuis l'admin).
    pub async fn tpe_status(&self) -> TpeStatus {
        let (mode, cfg) = self.snapshot();
        if cfg.payment_test {
            return TpeStatus { ok: true, detail: "Mode test (paiement simulé)".to_string() };
        }
        if mode == Mode::Sim {
            return TpeStatus { ok: true, detail: "Simulateur".to_string() };
        }
        if cfg.payment_com.trim().is_empty() {
            return TpeStatus { ok: false, detail: "Aucun port de paiement configuré".to_string() };
        }
        // Un paiement occupe COM2 : le port est pris, mais le TPE fonctionne.
        if self.payment_active.load(Ordering::SeqCst) {
            return TpeStatus { ok: true, detail: "Paiement en cours".to_string() };
        }
        let port = cfg.payment_com.clone();
        let baud = cfg.payment_baud;
        let (ok, detail) = tauri::async_runtime::spawn_blocking(move || {
            let (ok, detail) = mdb::check_reader(&port, baud);
            if ok {
                (ok, detail)
            } else {
                // Auto-réparation : le TPE ne répond pas (souvent la carte MDB
                // restée dans son bootloader après un redémarrage). On relance la
                // séquence d'init (sortie bootloader + activation) puis on
                // revérifie — plus besoin de lancer Brina à la main.
                mdb::ensure_firmware(&port, baud, 10);
                mdb::check_reader(&port, baud)
            }
        })
        .await
        .unwrap_or((false, "Diagnostic TPE interrompu".to_string()));
        TpeStatus { ok, detail }
    }

    /// Aperçu (sans envoi) de la trame d'ouverture pour un casier donné.
    pub fn preview_frame(&self, board: String, box_number: u32) -> Result<String, String> {
        let (_, cfg) = self.snapshot();
        let bytes = frame::encode(
            &cfg.frame_open,
            frame::board_index(&board),
            frame::box_addr(box_number, cfg.box_base),
        )?;
        Ok(frame::to_hex(&bytes))
    }
}

impl Default for Device {
    fn default() -> Self {
        Self::new()
    }
}
