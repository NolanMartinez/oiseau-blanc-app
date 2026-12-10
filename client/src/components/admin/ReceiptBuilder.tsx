import { useEffect, useMemo, useState } from 'react';
import { Printer, Plus, Trash2, ReceiptText, List } from 'lucide-react';
import api from '../../services/api';

// ─── Générateur de reçu imprimable (format ticket, marque Friggo) ───────────────

interface CompanyInfo {
  name: string;
  address: string;
  siret: string;
  phone: string;
  tvaRate: number;
}

interface Dish {
  id: string;
  name: string;
  price: number;
}

interface Item {
  dishId: string; // id du plat, '' (vide) ou '__custom' (saisie libre)
  label: string;
  qty: number;
  price: number; // prix unitaire
}

interface TicketData {
  companyName: string;
  address: string;
  siret: string;
  phone: string;
  tvaRate: number;
  number: string;
  date: string; // YYYY-MM-DD
  par: string;
  items: Item[];
  footer: string;
}

// URL absolue du logo (nécessaire : la fenêtre d'impression est about:blank,
// un chemin relatif ne s'y résoudrait pas).
const LOGO_URL = `${typeof window !== 'undefined' ? window.location.origin : ''}/logo-friggo.png`;

const money = (n: number) => n.toFixed(2).replace('.', ',');

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function frDate(iso: string): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

const lineTotal = (i: Item) => (Number(i.qty) || 0) * (Number(i.price) || 0);

function totals(d: TicketData) {
  const total = d.items.reduce((s, i) => s + lineTotal(i), 0);
  const ht = d.tvaRate > 0 ? total / (1 + d.tvaRate / 100) : total;
  const tva = total - ht;
  return { total, ht, tva };
}

// Construit le HTML interne du ticket (styles inline → identique aperçu / impression).
export function ticketInnerHtml(d: TicketData): string {
  const { total, ht, tva } = totals(d);

  const infoLine = d.number ? `N°${d.number}` : '';

  const itemsHtml = d.items
    .filter((i) => i.label.trim() && (Number(i.qty) || 0) > 0)
    .map((i) => {
      const qty = Number(i.qty) || 0;
      const unit = Number(i.price) || 0;
      const sub = qty > 1 ? `<div style="font-size:11px;color:#666;margin:-1px 0 2px;">${qty} × ${money(unit)} €</div>` : '';
      return `<div style="display:flex;justify-content:space-between;gap:10px;font-size:13px;margin:4px 0 0;">
        <span>${qty} ${escapeHtml(i.label)}</span><span>${money(qty * unit)}</span>
      </div>${sub}`;
    })
    .join('');

  const rule = (style: string) => `<div style="border-top:1px ${style} #111;margin:12px 0;"></div>`;

  return `
  <div style="width:300px;margin:0 auto;background:#fff;color:#111;padding:18px 16px;font-family:'Courier New',Courier,monospace;box-sizing:border-box;">
    <div style="text-align:center;"><img src="${LOGO_URL}" alt="Friggo" style="width:190px;max-width:72%;height:auto;display:inline-block;" /></div>
    ${d.companyName ? `<div style="text-align:center;font-size:10px;letter-spacing:3px;margin-top:8px;text-transform:uppercase;">${escapeHtml(d.companyName)}</div>` : ''}

    <div style="text-align:center;font-size:12px;margin-top:16px;line-height:1.6;">
      ${d.address ? escapeHtml(d.address).split(',').map((s) => s.trim()).filter(Boolean).join('<br>') : ''}
      ${d.siret ? `<div style="margin-top:8px;">Siret ${escapeHtml(d.siret)}</div>` : ''}
      ${d.phone ? `<div>Tél ${escapeHtml(d.phone)}</div>` : ''}
    </div>

    ${rule('solid')}
    <div style="text-align:center;font-size:13px;line-height:1.5;">
      ${infoLine ? `<div style="font-weight:700;">${escapeHtml(infoLine)}</div>` : ''}
      <div>${frDate(d.date)}</div>
      ${d.par.trim() ? `<div>Par ${escapeHtml(d.par.trim())}</div>` : ''}
    </div>
    ${rule('solid')}

    ${itemsHtml || '<div style="font-size:13px;color:#888;text-align:center;">Aucune ligne</div>'}

    <div style="text-align:center;font-size:24px;font-weight:700;margin:18px 0;">TOTAL : ${money(total)} €</div>

    ${rule('dashed')}
    <table style="width:100%;font-size:12px;border-collapse:collapse;">
      <tr style="color:#111;">
        <td style="padding:0;"></td>
        <td style="padding:0;">HT</td>
        <td style="padding:0;text-align:right;">TVA</td>
        <td style="padding:0;text-align:right;">TTC</td>
      </tr>
      <tr>
        <td style="padding:2px 0;">TVA ${money(d.tvaRate).replace(',00', '')}%</td>
        <td style="padding:2px 0;">${money(ht)}</td>
        <td style="padding:2px 0;text-align:right;">${money(tva)}</td>
        <td style="padding:2px 0;text-align:right;">${money(total)}</td>
      </tr>
    </table>
    ${rule('solid')}

    ${d.footer.trim() ? `<div style="text-align:center;font-size:13px;line-height:1.55;">${escapeHtml(d.footer).replace(/\n/g, '<br>')}</div>` : ''}
  </div>`;
}

function printTicket(d: TicketData) {
  const w = window.open('', 'PRINT', 'width=400,height=680');
  if (!w) {
    alert("Autorisez les fenêtres pop-up pour imprimer le reçu.");
    return;
  }
  w.document.write(
    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Reçu ${escapeHtml(d.number || '')}</title>` +
      `<style>@page{size:80mm auto;margin:4mm;} html,body{margin:0;padding:0;background:#fff;}</style></head>` +
      `<body>${ticketInnerHtml(d)}` +
      `<script>window.onload=function(){window.focus();window.print();};window.onafterprint=function(){window.close();};<\/script>` +
      `</body></html>`,
  );
  w.document.close();
}

export function ReceiptBuilder({ company }: { company: CompanyInfo }) {
  const today = new Date().toISOString().slice(0, 10);
  const [number, setNumber] = useState(String(Math.floor(Date.now() / 1000) % 100000));
  const [date, setDate] = useState(today);
  const [par, setPar] = useState('');
  const [items, setItems] = useState<Item[]>([{ dishId: '', label: '', qty: 1, price: 0 }]);
  const [footer, setFooter] = useState('Merci de votre visite !\nÀ bientôt sur Friggo.');
  const [dishes, setDishes] = useState<Dish[]>([]);

  // Liste des plats (pour choisir une désignation + pré-remplir le prix unitaire).
  useEffect(() => {
    api.get('/admin/dishes')
      .then((res) => setDishes(res.data.dishes ?? []))
      .catch(() => {});
  }, []);

  const data: TicketData = {
    companyName: company.name,
    address: company.address,
    siret: company.siret,
    phone: company.phone,
    tvaRate: Number(company.tvaRate) || 0,
    number,
    date,
    par,
    items,
    footer,
  };

  const preview = useMemo(() => ticketInnerHtml(data), [JSON.stringify(data)]);

  function setItem(idx: number, patch: Partial<Item>) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }
  function addItem() {
    setItems((prev) => [...prev, { dishId: '', label: '', qty: 1, price: 0 }]);
  }
  function removeItem(idx: number) {
    setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  }
  // Sélection d'un plat dans la liste : remplit la désignation et le prix unitaire.
  function chooseDish(idx: number, value: string) {
    if (value === '__custom') {
      setItem(idx, { dishId: '__custom', label: '' });
      return;
    }
    if (!value) {
      setItem(idx, { dishId: '', label: '' });
      return;
    }
    const dish = dishes.find((d) => d.id === value);
    if (dish) setItem(idx, { dishId: dish.id, label: dish.name, price: dish.price });
  }

  const input = 'w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:border-green-400';
  const label = 'block text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1.5';

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center gap-2 text-gray-800 font-semibold text-sm mb-1">
        <ReceiptText size={16} className="text-green-600" /> Générer un reçu
      </div>
      <p className="text-xs text-gray-500 mb-4">
        Remplissez les lignes, l'aperçu se met à jour en direct. « Imprimer » ouvre la boîte d'impression
        (choisissez votre imprimante ticket, ou « Enregistrer en PDF »).
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Formulaire */}
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>N° de reçu</label>
              <input value={number} onChange={(e) => setNumber(e.target.value)} className={input} />
            </div>
            <div>
              <label className={label}>Date</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={input} />
            </div>
          </div>

          <div>
            <label className={label}>Par (opérateur)</label>
            <input value={par} onChange={(e) => setPar(e.target.value)} placeholder="(option)" className={input} />
          </div>

          <div>
            <label className={label}>Lignes</label>
            <div className="space-y-3">
              {items.map((it, idx) => (
                <div key={idx}>
                  <div className="flex items-center gap-2">
                    {it.dishId === '__custom' ? (
                      <div className="flex-1 flex items-center gap-1">
                        <input
                          value={it.label}
                          onChange={(e) => setItem(idx, { label: e.target.value })}
                          placeholder="Nom du plat (hors liste)"
                          autoFocus
                          className={`${input} flex-1`}
                        />
                        <button
                          type="button"
                          onClick={() => chooseDish(idx, '')}
                          title="Revenir à la liste des plats"
                          className="text-gray-400 hover:text-gray-600 flex-shrink-0 p-1"
                        >
                          <List size={16} />
                        </button>
                      </div>
                    ) : (
                      <select
                        value={it.dishId}
                        onChange={(e) => chooseDish(idx, e.target.value)}
                        className={`${input} flex-1`}
                      >
                        <option value="">— Choisir un plat —</option>
                        {dishes.map((d) => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                        <option value="__custom">Autre (hors liste)…</option>
                      </select>
                    )}
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={it.qty}
                      onChange={(e) => setItem(idx, { qty: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
                      title="Quantité"
                      className="w-16 px-2 py-2 rounded-lg border border-gray-200 text-sm text-right focus:outline-none focus:border-green-400"
                    />
                    <span className="text-gray-300 text-sm">×</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={it.price}
                      onChange={(e) => setItem(idx, { price: Number(e.target.value) })}
                      title="Prix unitaire (€)"
                      className="w-20 px-2 py-2 rounded-lg border border-gray-200 text-sm text-right focus:outline-none focus:border-green-400"
                    />
                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      className="text-gray-300 hover:text-red-500 transition-colors flex-shrink-0"
                      title="Supprimer la ligne"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  {it.label.trim() && (
                    <p className="text-[11px] text-gray-400 mt-1 ml-1">
                      {it.qty} × {money(Number(it.price) || 0)} € = <span className="font-semibold text-gray-600">{money(lineTotal(it))} €</span>
                    </p>
                  )}
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={addItem}
              className="mt-3 flex items-center gap-1.5 text-sm text-green-700 hover:text-green-800 font-medium"
            >
              <Plus size={15} /> Ajouter une ligne
            </button>
          </div>

          <div>
            <label className={label}>Message de bas de page</label>
            <textarea
              value={footer}
              onChange={(e) => setFooter(e.target.value)}
              rows={3}
              className={`${input} resize-none`}
            />
          </div>

          <p className="text-xs text-gray-400">
            Le taux de TVA ({money(Number(company.tvaRate) || 0).replace(',00', '')} %) et les coordonnées viennent des
            paramètres ci-dessus. HT / TVA sont calculés depuis le total TTC.
          </p>

          <button
            type="button"
            onClick={() => printTicket(data)}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-gray-900 text-white text-sm font-semibold hover:bg-black transition-colors"
          >
            <Printer size={15} /> Imprimer / PDF
          </button>
        </div>

        {/* Aperçu */}
        <div>
          <label className={label}>Aperçu</label>
          <div className="bg-gray-100 rounded-xl p-4 flex justify-center overflow-auto">
            <div
              className="bg-white shadow-sm"
              style={{ boxShadow: '0 1px 8px rgba(0,0,0,0.12)' }}
              dangerouslySetInnerHTML={{ __html: preview }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
