import { useEffect, useRef, useState } from "react";
import { Wifi, WifiOff, CreditCard, RadioTower, RefreshCw, Thermometer, HardDrive, Cpu, Snowflake, Play } from "lucide-react";
import { useLang } from "../../i18n";
import { useKiosk } from "../../state/kiosk";
import { hardware } from "../../hardware";
import { pingBackend, pushStatus } from "../../sync";
import { SETTING_KEYS } from "../../db";

const RELEASE = "1.0.0";

function StatusDot({ ok }: { ok: boolean }) {
  return <span className={`inline-block h-3 w-3 rounded-full ${ok ? "bg-green-500" : "bg-red-500"}`} />;
}

export function SystemStatusScreen() {
  const { t } = useLang();
  const { setting } = useKiosk();
  const [temp, setTemp] = useState<number | null>(null);
  const [online, setOnline] = useState(false);
  const [defrostMsg, setDefrostMsg] = useState("");
  const [tpe, setTpe] = useState<{ ok: boolean; detail: string } | null>(null);
  const [tpeTesting, setTpeTesting] = useState(false);
  const mdbEnabled = setting(SETTING_KEYS.mdbEnabled) === "1";
  const machineName = setting(SETTING_KEYS.machineName, "Frigo 1");

  async function runDefrost() {
    setDefrostMsg("…");
    await hardware.defrost("A");
    setDefrostMsg("✓");
    window.setTimeout(() => setDefrostMsg(""), 2000);
  }

  // Diagnostic du TPE : interroge réellement le lecteur, affiche le résultat et
  // le remonte au serveur (visible à distance dans l'admin).
  async function checkTpe(manual = false) {
    if (manual) setTpeTesting(true);
    try {
      const st = await hardware.tpeStatus();
      setTpe(st);
      void pushStatus(setting(SETTING_KEYS.backendUrl), setting(SETTING_KEYS.frigoId), {
        tpeOk: st.ok,
        tpeDetail: st.detail,
      });
    } catch {
      setTpe({ ok: false, detail: "Diagnostic impossible" });
    } finally {
      if (manual) setTpeTesting(false);
    }
  }

  // Contrôle initial du TPE à l'ouverture de l'écran.
  useEffect(() => {
    void checkTpe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Température : on échantillonne souvent (30 s) mais on N'AFFICHE qu'une MOYENNE,
  // rafraîchie toutes les 5 min → valeur stable et représentative (pas de sauts).
  const samplesRef = useRef<number[]>([]);
  useEffect(() => {
    let active = true;

    async function sample() {
      try {
        const tp = await hardware.readTemperature("A");
        if (typeof tp === "number" && Number.isFinite(tp)) samplesRef.current.push(tp);
      } catch {
        /* sonde indisponible (mode Réel + sonde HS) : on n'échantillonne rien */
      }
      const net = await pingBackend(setting(SETTING_KEYS.backendUrl));
      if (active) setOnline(net);
    }

    function publishAverage() {
      const s = samplesRef.current;
      if (s.length === 0) return;
      const avg = s.reduce((a, b) => a + b, 0) / s.length;
      if (active) setTemp(Math.round(avg * 10) / 10);
      samplesRef.current = [];
    }

    // Lecture initiale immédiate (sinon l'écran resterait vide jusqu'à la 1re moyenne).
    (async () => {
      try {
        const tp = await hardware.readTemperature("A");
        if (typeof tp === "number" && Number.isFinite(tp)) {
          samplesRef.current.push(tp);
          if (active) setTemp(tp);
        }
      } catch {
        /* sonde indisponible : l'affichage reste « — » */
      }
      if (active) setOnline(await pingBackend(setting(SETTING_KEYS.backendUrl)));
    })();

    const sampleId = window.setInterval(sample, 30_000); // échantillon toutes les 30 s
    const avgId = window.setInterval(publishAverage, 5 * 60_000); // moyenne toutes les 5 min
    return () => {
      active = false;
      clearInterval(sampleId);
      clearInterval(avgId);
    };
  }, [setting]);

  const rows: { icon: React.ReactNode; label: string; ok: boolean }[] = [
    { icon: <RadioTower size={20} />, label: t("comm"), ok: true },
    { icon: <CreditCard size={20} />, label: t("payment_system"), ok: tpe ? tpe.ok : mdbEnabled },
    { icon: online ? <Wifi size={20} /> : <WifiOff size={20} />, label: t("internet"), ok: online },
    { icon: <RefreshCw size={20} />, label: t("updated"), ok: true },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-[var(--line)] bg-white px-6 py-4">
        <h2 className="text-2xl font-extrabold">{t("status_title")}</h2>
        <div className="flex items-center gap-3">
          {defrostMsg && <span className="font-mono text-sm text-[var(--ink-faint)]">{defrostMsg}</span>}
          <button
            onClick={runDefrost}
            className="flex items-center gap-2 rounded-xl bg-[var(--blue)] px-4 py-2.5 font-bold text-white active:opacity-80"
          >
            <Snowflake size={18} />
            {t("defrost")}
          </button>
        </div>
      </div>

      <div className="grid flex-1 grid-cols-1 content-start gap-5 overflow-y-auto p-6 md:grid-cols-2">
        {/* État liaisons */}
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="mb-4 text-lg font-bold">{t("comm")}</p>
          <div className="space-y-3">
            {rows.map((r) => (
              <div key={r.label} className="flex items-center justify-between">
                <span className="flex items-center gap-3 text-[var(--ink-soft)]">
                  {r.icon}
                  {r.label}
                </span>
                <StatusDot ok={r.ok} />
              </div>
            ))}
          </div>
        </div>

        {/* Terminal de paiement (TPE) — contrôle réel + remontée à distance */}
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <p className="text-lg font-bold">{t("payment_system")}</p>
            <button
              onClick={() => checkTpe(true)}
              disabled={tpeTesting}
              className="flex items-center gap-2 rounded-xl bg-[var(--blue)] px-4 py-2 text-sm font-bold text-white active:opacity-80 disabled:opacity-50"
            >
              <Play size={16} />
              {tpeTesting ? "…" : t("test")}
            </button>
          </div>
          <div className="flex items-center gap-4">
            <CreditCard size={36} className={tpe?.ok ? "text-[var(--green)]" : "text-red-500"} />
            <div>
              <p className="text-xl font-extrabold">
                {tpe == null ? "…" : tpe.ok ? "TPE OK" : "TPE en erreur"}
              </p>
              <p className="text-sm text-[var(--ink-faint)]">{tpe?.detail ?? ""}</p>
            </div>
            <div className="ml-auto"><StatusDot ok={!!tpe?.ok} /></div>
          </div>
        </div>

        {/* Réfrigération */}
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="mb-4 text-lg font-bold">{t("temperature")}</p>
          <div className="flex items-center gap-4">
            <Thermometer size={40} className="text-[var(--blue)]" />
            <span className="text-5xl font-extrabold">
              {temp != null ? `${temp.toFixed(1)}°C` : "—"}
            </span>
          </div>
          <div className="mt-4 flex items-center justify-between text-[var(--ink-soft)]">
            <span>{t("machine_in_phase")}</span>
            <StatusDot ok={true} />
          </div>
        </div>

        {/* Stockage / version */}
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="mb-4 text-lg font-bold">{t("flash_free")}</p>
          <div className="flex items-center gap-4">
            <HardDrive size={36} className="text-[var(--green)]" />
            <span className="text-3xl font-extrabold">65,9 %</span>
          </div>
        </div>

        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="mb-4 text-lg font-bold">{t("release")}</p>
          <div className="flex items-center gap-4">
            <Cpu size={36} className="text-[var(--ink-soft)]" />
            <div>
              <p className="text-2xl font-extrabold">Friggo Borne {RELEASE}</p>
              <p className="text-sm text-[var(--ink-faint)]">{machineName}</p>
              <p className={`text-sm font-semibold ${online ? "text-green-600" : "text-red-500"}`}>
                {online ? t("online") : t("offline")}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
