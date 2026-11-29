import { useState, useEffect, useRef } from 'react';
import { useApp } from './context/AppContext';
import { showToast } from './components/ui/Toast';
import { needsAttention, decodeMaybeDouble, materialZuerst } from './lib/utils';
import { mitKleinteilPauschale } from './lib/sonderpositionen';
import { getActiveOfferteId, setActiveOfferteId, getMargin } from './lib/settings';
import { vkAusEk } from './lib/marge';
import { parsePartTitle } from './lib/partTitle';
import { detectPrice, resolveChfPrice, fxHinweis } from './lib/currency';
import { BOOKMARKLET_VERSION } from './lib/bookmarklet';
import { useVersionCheck } from './hooks/useVersionCheck';
import { useIsDesktop } from './hooks/useIsDesktop';
import { useSwipeToOpen } from './hooks/useSwipeToOpen';
import { offerteNr, nextVersion, sumPositions, roundToRappen, VORKASSE_BEDINGUNG, SCHLUSSRECHNUNG_NOTIZ, ANZAHLUNG_BEDINGUNG, ANZAHLUNG_PROZENT, mitMaterialHinweis, ohneMaterialHinweis, ersetzeNummer, OFFERTE_REF, ANZAHLUNG_REF } from './lib/offerte-docs';
import { hardReload } from './lib/reload';
import { driveNachholenStarten, finishDriveCallback, isDriveCallback } from './lib/drive';
import { naechsteNr, kleinsteFreieNr } from './lib/nummern';
import { versandFuerNeueRechnung } from './lib/zahlungsfrist';
import { computeRechnungTotals, withOffertePositionen, migrateAnzahlungEntwurf, findQuellOfferte, hoechsteRechnungNr, rechnungArt } from './lib/rechnung-totals';
import { ohneMaterialZe } from './lib/ze';

import Spinner from './components/ui/Spinner';
import Sheet, { SheetClose } from './components/ui/Sheet';
import ReauthModal from './components/ui/ReauthModal';
import UpdateBanner from './components/ui/UpdateBanner';
import LoginPage from './components/LoginPage';
import NavBar from './components/NavBar';
import TabBar from './components/TabBar';
import Sidebar from './components/Sidebar';
import Dashboard from './components/Dashboard';
import { SFPerson, SFWrench, SFDoc, SFReceipt } from './components/Icons';
import CustomerList from './components/kunden/CustomerList';
import CustomerForm from './components/kunden/CustomerForm';
import CustomerDetail from './components/kunden/CustomerDetail';
import OrderList from './components/auftraege/OrderList';
import OrderForm from './components/auftraege/OrderForm';
import OrderDetail from './components/auftraege/OrderDetail';
import OfferteList from './components/offerten/OfferteList';
import OfferteForm from './components/offerten/OfferteForm';
import OfferteDetail from './components/offerten/OfferteDetail';
import { ActiveOfferteBanner } from './components/offerten/ActiveOfferte';
import { isOpenOfferte } from './hooks/useActiveOfferte';
import ImportPartSheet, { type ImportPayload } from './components/offerten/ImportPartSheet';
import PdfImportSheet, { type PdfImportZiel } from './components/ui/PdfImportSheet';
import { toPositionen, findKunde, neuerKunde, importTitel, type PdfImportResult } from './lib/pdf-import';
import StatistikDashboard from './components/statistiken/StatistikDashboard';
import SettingsView from './components/einstellungen/SettingsView';
import RechnungenList from './components/rechnungen/RechnungenList';
import RechnungForm from './components/rechnungen/RechnungForm';
import RechnungDetail from './components/rechnungen/RechnungDetail';

import type { MaterialPosition, Customer, Order, Offerte, Position, Rechnung, ServiceItem, TabId, Vehicle } from './types';
import { wartungsOfferte } from './lib/wartung-teile';
import { mitGelernterArbeitZe, zeFuer } from './lib/ze-memory';

export default function App() {
  const {
    customers, orders, offerten, rechnungen,
    syncStatus, token, authChecked, loading,
    userEmail, sessionExpired, updateToken,
    handleLogin, handleLogout,
    addCustomer, updateCustomer, deleteCustomer,
    addOrder, updateOrder, setAuftragVersand, deleteOrder,
    addOfferte, updateOfferte, deleteOfferte,
    addRechnung, updateRechnung, deleteRechnung,
    addMaterial, docKunde, docVehicle, wartungTeile, zeEintraege,
  } = useApp();

  const updateAvailable = useVersionCheck();
  // A Shortcut may open /offerten?import_url=… instead of the root; land on that tab.
  // /schlussrechnungen opens the Schlussrechnungen list directly.
  const [tab, setTab] = useState<TabId>(() => {
    if (isDriveCallback()) return 'einstellungen';
    const path = window.location.pathname.replace(/\/+$/, '');
    return path === '/offerten' ? 'offerten' : path === '/schlussrechnungen' ? 'schlussrechnungen' : 'dashboard';
  });
  // Back from Google's consent page: finish the Drive connection once signed in.
  useEffect(() => { if (token) void finishDriveCallback(); }, [token]);
  // Drive uploads cut off on a phone (app paused by the PDF viewer, reload, offline) continue once signed in.
  useEffect(() => { if (token) driveNachholenStarten(); }, [token]);
  const [fabOpen, setFabOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Laptop / desktop: docked sidebar, centered dialogs, table lists (see globals.css).
  const isDesktop = useIsDesktop();
  // Phone / tablet: a right swipe opens the menu drawer (menu button keeps working).
  useSwipeToOpen(!isDesktop && !sidebarOpen && !fabOpen && !sessionExpired, () => setSidebarOpen(true));

  /* Keyboard: clickable list rows are focusable (tabIndex); Enter or Space on a
     focused row opens it like a click. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = e.target as HTMLElement | null;
      if (!el?.classList?.contains('list-row') || el.tabIndex < 0) return;
      e.preventDefault();
      el.click();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const [showNC,   setShowNC]   = useState(false);
  const [showNO,   setShowNO]   = useState(false);
  const [showNOff, setShowNOff] = useState(false);
  const [showNR,   setShowNR]   = useState(false);
  const [newOCid,  setNewOCid]  = useState<string | null>(null);
  const [afterSave, setAfterSave] = useState<string | null>(null);

  const [selC,     setSelC]     = useState<Customer | null>(null);
  const [editC,    setEditC]    = useState<Customer | null>(null);
  const [selO,     setSelO]     = useState<Order | null>(null);
  const [selOInEdit, setSelOInEdit] = useState(false);
  const [selOff,   setSelOff]   = useState<Offerte | null>(null);
  const [editOff,  setEditOff]  = useState<Offerte | null>(null);
  const [selR,     setSelR]     = useState<Rechnung | null>(null);
  const [editR,    setEditR]    = useState<Rechnung | null>(null);
  const [pdfImport, setPdfImport] = useState<PdfImportZiel | null>(null);

  const [importPayload, setImportPayload] = useState<ImportPayload | null>(null);
  const [importTargetId, setImportTargetId] = useState<string | undefined>(undefined);
  const [pendingImport, setPendingImport] = useState<{ payload: ImportPayload; offerteId?: string; fromBookmarklet: boolean } | null>(null);
  const [prefillMat, setPrefillMat] = useState<MaterialPosition | null>(null);
  const [prefillCid, setPrefillCid] = useState<string | undefined>(undefined);

  // Entry point for the iOS-Shortcut / share-sheet / desktop-bookmarklet part
  // import: a Shortcut or bookmarklet opens https://<app>/?import_url=<link>
  // (plus, from the bookmarklet, import_title/import_price/import_artnr already
  // extracted client-side). Captured once on mount (independent of login state,
  // since this component never remounts across the login transition) and
  // stripped from the URL so a reload doesn't repeat it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawUrl = params.get('import_url');
    const rawText = params.get('import_text');
    const rawTitle = params.get('import_title');
    const rawPrice = params.get('import_price');
    const rawArtnr = params.get('import_artnr');
    const rawCurrency = params.get('import_currency');
    if (rawUrl || rawText) {
      // URLSearchParams.get() already undoes one layer of percent-encoding; some
      // iOS Shortcuts "URL öffnen" actions re-encode a value that was already
      // encoded, so undo any further layers too (see decodeMaybeDouble).
      const url = rawUrl ? decodeMaybeDouble(rawUrl) : undefined;
      const text = rawText ? decodeMaybeDouble(rawText) : undefined;
      const title = rawTitle ? decodeMaybeDouble(rawTitle) : undefined;
      const price = rawPrice ? decodeMaybeDouble(rawPrice) : undefined;
      const artnr = rawArtnr ? decodeMaybeDouble(rawArtnr) : undefined;
      const currency = rawCurrency ? decodeMaybeDouble(rawCurrency) : undefined;

      // An unresolved Shortcuts variable placeholder (e.g. the literal text
      // "[Textausgabe (URL-codiert)]" instead of the actual shared value) looks
      // nothing like a URL/price/title — surface it loudly instead of silently
      // failing, since it means the Shortcut itself is misconfigured.
      const looksLikePlaceholder = (v?: string) => !!v && /^\[.*\]$/.test(v.trim());
      if (looksLikePlaceholder(url) || looksLikePlaceholder(text)) {
        console.warn('[Import] received an unresolved Shortcuts placeholder instead of real data.', { rawUrl, rawText, decodedUrl: url, decodedText: text });
      }

      const fromBookmarklet = params.get('import_src') === 'bookmarklet';
      // Bookmarks saved before v2 opened every import twice (window.open with
      // "noopener" always returns null, so the fallback link fired as well).
      // The second, identical import within a few seconds is dropped.
      const dupKey = 'garageos.lastImport';
      const sig = JSON.stringify([url, text, title, price, artnr]);
      let duplicate = false;
      try {
        const last = JSON.parse(localStorage.getItem(dupKey) || 'null') as { sig: string; at: number } | null;
        duplicate = !!last && last.sig === sig && Date.now() - last.at < 8000;
        if (!duplicate) localStorage.setItem(dupKey, JSON.stringify({ sig, at: Date.now() }));
      } catch { /* storage unavailable: import normally */ }
      if (fromBookmarklet && params.get('import_v') !== BOOKMARKLET_VERSION) {
        setTimeout(() => showToast('Lesezeichen veraltet – bitte unter Einstellungen → Teile-Import neu anlegen', 'error', 7000), 600);
      }
      if (duplicate) {
        console.warn('[Import] identical import a moment ago, skipped:', sig);
        if (window.history.length <= 1) window.close();
      } else setPendingImport({
        payload: { url, text, title, price, currency, artikelnummer: artnr, _rawUrl: rawUrl ?? undefined, _rawText: rawText ?? undefined },
        offerteId: params.get('offerte_id') || undefined,
        fromBookmarklet,
      });
      params.delete('import_url'); params.delete('import_text');
      params.delete('import_title'); params.delete('import_price'); params.delete('import_artnr'); params.delete('import_currency');
      params.delete('offerte_id'); params.delete('import_src'); params.delete('import_v');
      const rest = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : ''));
    }
  }, []);

  // Once the data is loaded, a captured import goes straight into the active
  // Offerte (or the one named by ?offerte_id=) when the part is fully known:
  // The active Offerte is only ever set by an explicit user choice (nav-bar
  // pill, list toggle, banner button), never by opening or saving one.
  // title plus EK. Without such an Offerte, or with anything missing, the
  // import sheet opens instead so the user can complete and place it by hand.
  const importStarted = useRef(false);
  useEffect(() => {
    if (!pendingImport || !token || loading || importStarted.current) return;
    importStarted.current = true;
    const { payload, offerteId, fromBookmarklet } = pendingImport;
    const wanted = offerteId || getActiveOfferteId();
    const target = offerten.find((o) => o.id === wanted && isOpenOfferte(o));
    const openSheet = (p: ImportPayload) => {
      setImportTargetId(target?.id);
      setImportPayload(p);
      setPendingImport(null);
      importStarted.current = false;
    };
    if (!target) { openSheet(payload); return; }

    (async () => {
      let part: { title?: string; ek?: string; ekHinweis?: string; artikelnummer?: string; link?: string };
      try {
        if (payload.title || payload.price) {
          // Bookmarklet: price text as read on the page ("EUR 45,00"); into CHF
          // here. Unknown currency or no exchange rate -> the sheet asks.
          const chf = await resolveChfPrice(detectPrice(payload.price, payload.currency));
          if (chf.status === 'unknown_currency' || chf.status === 'rate_failed') { openSheet(payload); return; }
          part = {
            title: payload.title, artikelnummer: payload.artikelnummer, link: payload.url,
            ek: chf.status === 'ok' ? chf.ek : undefined,
            ekHinweis: chf.status === 'ok' && chf.fx ? fxHinweis(chf.fx) : undefined,
          };
        } else {
          // Share-sheet path: nothing extracted client-side yet; the server
          // returns the EK already in CHF (or flags it).
          const r = await fetch('/api/import-part', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data: { title?: string; ek?: string; ekHinweis?: string; preisStatus?: string; artikelnummer?: string; quelle?: string } = await r.json();
          if (data.preisStatus) { openSheet(payload); return; }
          part = { title: data.title, ek: data.ek, ekHinweis: data.ekHinweis, artikelnummer: data.artikelnummer, link: data.quelle || payload.url };
        }
        const parsed = parsePartTitle(part.title ?? '');
        const beschreibung = parsed.name;
        const artikelnummer = part.artikelnummer || parsed.artikelnummer;
        const ek = parseFloat(part.ek ?? '');
        if (!beschreibung || !(ek > 0)) {
          // part.ek is CHF at this point, so say so — the sheet must not re-guess it.
          openSheet({ ...payload, title: part.title, price: part.ek, currency: part.ek ? 'CHF' : undefined, artikelnummer: part.artikelnummer });
          return;
        }
        const vk = vkAusEk(ek, getMargin());
        await handleAddImportedPartToOfferte(target.id, {
          typ: 'material', beschreibung, menge: '1', stueckpreis: vk, preis: vk,
          link: part.link || undefined, ek: part.ek, ekHinweis: part.ekHinweis, marge: String(getMargin()), artikelnummer: artikelnummer || undefined,
        });
        setPendingImport(null);
        importStarted.current = false;
        setTab('offerten');
        // The bookmarklet opened this tab just for the import: hand the user
        // back to the shop page once the toast was readable. Never closes a
        // tab that has been navigated in.
        if (fromBookmarklet && window.history.length <= 1) setTimeout(() => window.close(), part.ekHinweis ? 5000 : 1800);
      } catch (e) {
        console.warn('[Import] direct import failed, falling back to the import sheet:', e);
        openSheet(payload);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingImport, token, loading]);

  // Open detail sheets hold a snapshot; re-point them at fresh rows after a background refresh.
  // Keep the old snapshot if the row vanished (deleted elsewhere) so the sheet doesn't blank out mid-view.
  useEffect(() => { setSelC((p) => (p && customers.find((x) => x.id === p.id)) || p); }, [customers]);
  useEffect(() => { setSelO((p) => (p && orders.find((x) => x.id === p.id)) || p); }, [orders]);
  useEffect(() => { setSelOff((p) => (p && offerten.find((x) => x.id === p.id)) || p); }, [offerten]);
  useEffect(() => { setSelR((p) => (p && rechnungen.find((x) => x.id === p.id)) || p); }, [rechnungen]);

  // Old single-line Anzahlungsrechnung drafts are rewritten once with every Offerte position.
  const migratedAnz = useRef(new Set<string>());
  useEffect(() => {
    if (loading) return;
    for (const r of rechnungen) {
      if (migratedAnz.current.has(r.id)) continue;
      const upd = migrateAnzahlungEntwurf(r, offerten);
      if (!upd) continue;
      migratedAnz.current.add(r.id);
      void updateRechnung(upd).catch(() => migratedAnz.current.delete(r.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, rechnungen, offerten]);

  const todos = orders.filter((o) => needsAttention(o, rechnungen));

  // Any open sheet/detail can hold unsaved local edits (Offerte positions, inline
  // status changes, a half-filled new-customer form, …) — force-reloading through
  // one would silently discard it, same failure mode as the offerten save bug.
  // So: reload the instant it's safe (nothing open), and the instant it becomes
  // safe again if a new version lands while something is.
  const anySheetOpen = showNC || showNO || showNOff || showNR || !!afterSave
    || !!selC || !!editC || !!selO || !!selOff || !!editOff || !!selR || !!editR || !!importPayload || !!pendingImport;
  const reloadTriggered = useRef(false);
  useEffect(() => {
    if (!updateAvailable || anySheetOpen || reloadTriggered.current) return;
    reloadTriggered.current = true;
    hardReload();
  }, [updateAvailable, anySheetOpen]);

  if (!authChecked) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Spinner />
      </div>
    );
  }

  if (!token) return <LoginPage onLogin={handleLogin} />;

  if (loading) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
        <Spinner size={36} />
        <span className="sf-subhead" style={{ fontSize: 15, color: 'var(--label2)' }}>Wird geladen…</span>
      </div>
    );
  }

  /* ── Customer handlers ── */
  async function handleAddCustomer(data: Omit<Customer, 'id' | 'createdAt'>) {
    const id = await addCustomer(data);
    setShowNC(false); setAfterSave(id);
  }
  async function handleDeleteCustomer(id: string) {
    await deleteCustomer(id); setSelC(null);
  }

  /* ── Order handlers ── */
  async function handleAddOrder(data: Pick<Order, 'customerId' | 'vehicleId' | 'beanstandungen' | 'notizen'>) {
    await addOrder(data);
    setShowNO(false); setNewOCid(null);
  }
  async function handleUpdateOrder(upd: Order, cp: Partial<Customer> | null) {
    const saved = await updateOrder(upd, cp);
    setSelO((p) => (p?.id === saved.id ? saved : p)); setSelOInEdit(false);
  }
  async function handleAuftragVersand(id: string, versendetAm: string | undefined) {
    await setAuftragVersand(id, versendetAm);
    setSelO((p) => (p?.id === id ? { ...p, versendetAm } : p));
  }
  /** Versendedatum a Rechnung created from this Offerte takes over from its Auftrag. */
  const versandAusAuftrag = (offertId: string) =>
    versandFuerNeueRechnung(orders.find((o) => o.offertId === offertId), rechnungen);
  async function handleDeleteOrder(id: string) {
    await deleteOrder(id); setSelO(null); setSelOInEdit(false);
  }

  /* ── Offerte handlers ── */
  async function handleUpdateOfferte(upd: Offerte) {
    const saved = await updateOfferte(upd);
    // Functional: a save flushed while the sheet closes must not reopen it.
    setSelOff((p) => (p?.id === saved.id ? saved : p));
  }
  /** Auto-save of the Offerte form: the first save of a new Offerte creates it,
      every later one updates the stored row. A throw keeps the form's input and
      shows the error there. */
  async function handleSaveOfferte(data: Omit<Offerte, 'id' | 'createdAt'>, existing?: Offerte, autoNummer = false): Promise<Offerte> {
    if (!existing) {
      const { offertNumber, ...rest } = data;
      return addOfferte(rest, autoNummer ? undefined : { offertNumber });
    }
    const saved = await updateOfferte({ ...existing, ...data });
    setEditOff((p) => (p?.id === saved.id ? saved : p));
    // Invoices made from this Offerte quote its number in title, notes and snapshot.
    const alt = offerteNr(existing), neu = offerteNr(saved);
    if (alt !== neu) {
      for (const r of rechnungen.filter((x) => x.offertId === existing.id)) {
        await updateRechnung({
          ...r,
          titel: ersetzeNummer(r.titel, OFFERTE_REF, alt, neu),
          notizen: ersetzeNummer(r.notizen, OFFERTE_REF, alt, neu),
          ...(r.offertNr === alt ? { offertNr: neu } : {}),
        });
      }
    }
    return saved;
  }
  /* Next automatic numbers (highest existing + 1) and duplicate checks. */
  const naechsteOrderNr = naechsteNr(orders.map((o) => o.orderNumber));
  /** Offerten fill gaps: the smallest number not in use (else highest + 1). */
  const naechsteOffertNr = kleinsteFreieNr(offerten.map((o) => o.offertNumber));
  /** Each Rechnung type has its own sequence; the new-Rechnung form creates normal Rechnungen. */
  const naechsteRechnungNr = hoechsteRechnungNr(rechnungen, 'standard') + 1;
  /** Versions share their number ("12", "12_2"), so only the same version counts as taken. */
  const offertNrVergeben = (self?: Offerte) => (n: number) =>
    offerten.some((o) => o.id !== self?.id && o.offertNumber === n && (o.version ?? 1) === (self?.version ?? 1));
  /** Only the same type counts as taken: Rechnung #1 and Schlussrechnung #1 may coexist. */
  const rechnungNrVergeben = (self?: Rechnung) => (n: number) =>
    rechnungen.some((r) => r.id !== self?.id && r.rechnungNumber === n && rechnungArt(r) === rechnungArt(self ?? {}));
  async function handleDeleteOfferte(id: string) {
    await deleteOfferte(id); setSelOff(null);
    if (getActiveOfferteId() === id) setActiveOfferteId('');
  }
  /** "Offerte erstellen" in the Wartungsplan: a draft for the vehicle, opened
      in the Offerten tab for pricing. Per picked (or due) item it carries the
      positions entered for that item on this vehicle before (never those of
      another vehicle), else one Arbeit line without price. Nothing is assumed. An Offerte is only a proposal: the
      vehicle and its Wartungsplan are not written here. Intervals advance only
      via "Gemacht" (serviceErledigt). */
  async function handleOfferteAusWartungsplan(vehicle: Vehicle, items: ServiceItem[]) {
    const plan = wartungsOfferte(vehicle, items, wartungTeile);
    const { wartung, uebernommen } = plan;
    // Arbeit lines without ZE: the ZE stored for this task and vehicle configuration, if any.
    const gelernt = mitGelernterArbeitZe(plan.positionen, zeEintraege, vehicle);
    // Over 100 ZE (Arbeit + material ZE, each once): the Kleinteil Pauschale, as in the Offerte form.
    const positionen = materialZuerst(mitKleinteilPauschale(gelernt.positionen));
    const t = sumPositions(positionen);
    const created = await addOfferte({
      customerId: vehicle.customerId, vehicleId: vehicle.id,
      titel: 'Wartung gemäss Wartungsplan', positionen, wartung,
      zahlungsziel: '10',
      totalBetrag: t.total.toFixed(2), totalArbeit: t.totalArbeit.toFixed(2),
      totalMaterial: t.totalMaterial.toFixed(2), totalZE: t.totalZE,
    });
    if (uebernommen.length) showToast(`Gespeicherte Teile übernommen: ${uebernommen.join(', ')}`, 'success', 5000);
    setSelC(null); setTab('offerten'); setSelOff(created);
  }
  async function handleDuplicateOfferte(offerte: Offerte) {
    // A copy based on an existing Offerte is its next version ("12_2"),
    // same number; status, AB and material order state are not carried over.
    const { id, offertNumber, status, createdAt, ab, materialStatus, ...rest } = offerte;
    const dup = await addOfferte({
      ...rest,
      version: nextVersion(offerte, offerten),
      basisOffertId: offerte.id,
    }, { offertNumber: offerte.offertNumber });
    setSelOff(dup);
  }
  async function handleCreateMaterialofferte(offerte: Offerte, positionen: Position[]) {
    // Reine Materialofferte: same offertNumber, next version, only the material
    // positions (with their Versandkosten; Pauschalen are services, not material),
    // and the 50% Vorkasse terms as default remarks.
    const mat = positionen
      .filter((p): p is MaterialPosition => p.typ === 'material' && p.art !== 'pauschale')
      .map(({ bestellt, ...p }) => ohneMaterialZe(p));
    const t = sumPositions(mat);
    const { id, offertNumber, status, createdAt, ab, materialStatus, ...rest } = offerte;
    const baseTitel = (offerte.titel ?? '').replace(/^Materialofferte( – )?/, '');
    const created = await addOfferte({
      ...rest,
      art: 'material',
      version: nextVersion(offerte, offerten),
      basisOffertId: offerte.id,
      titel: baseTitel ? `Materialofferte – ${baseTitel}` : 'Materialofferte',
      notizen: mitMaterialHinweis(offerte.notizen),
      positionen: mat,
      // Material prices only: the ZE of the parts stay with the Haupt-Offerte.
      totalArbeit: '0.00',
      totalMaterial: t.totalMaterial.toFixed(2),
      totalBetrag: t.total.toFixed(2),
      totalZE: 0,
      zahlungsbedingung: VORKASSE_BEDINGUNG,
      zusatznotiz: SCHLUSSRECHNUNG_NOTIZ,
      anzahlungErforderlich: true,
    }, { offertNumber: offerte.offertNumber });
    setSelOff(created);
  }
  /* The Anzahlungsrechnung lists every accepted position of the Offerte; the
     amount due is ANZAHLUNG_PROZENT of their sum (see computeRechnungTotals). */
  async function handleCreateAnzahlung(offerte: Offerte, positionen: Position[]) {
    const nr = offerteNr(offerte);
    const pos = positionen.map((p) => (p.typ === 'material' ? (({ bestellt, ...m }) => m)(p) : p));
    const t = sumPositions(pos);
    const betrag = roundToRappen(t.total * ANZAHLUNG_PROZENT / 100).toFixed(2);
    await addRechnung({
      customerId: offerte.customerId,
      vehicleId: offerte.vehicleId,
      offertId: offerte.id,
      versendetAm: versandAusAuftrag(offerte.id),
      art: 'anzahlung',
      anzahlungProzent: ANZAHLUNG_PROZENT,
      titel: `Anzahlungsrechnung – Offerte #${nr}`,
      positionen: pos,
      // Gesamtbetrag, Anzahlung and Restbetrag are shown in the totals section.
      notizen: mitMaterialHinweis(`Positionen gemäss Offerte / Auftragsbestätigung Nr. ${nr}.`),
      // Vorkasse: due before work starts, so no "Tage netto" due date.
      zahlungsFrist: '0',
      zahlungsbedingung: ANZAHLUNG_BEDINGUNG,
      kleinteilManuell: false,
      totalBetrag: betrag,
      totalArbeit: t.totalArbeit.toFixed(2),
      totalMaterial: t.totalMaterial.toFixed(2),
      totalZE: t.totalZE,
    });
    setSelOff(null);
    setTab('anzahlungsrechnungen');
  }
  /* Schlussrechnung: every position of the Offerte (as listed on the
     Anzahlungsrechnung) minus the Anzahlung already billed; the amount due is the
     Restbetrag shown on the Anzahlungsrechnung. */
  async function handleCreateSchlussrechnung(anz: Rechnung) {
    const off = findQuellOfferte(anz, offerten);
    // Older Anzahlungsrechnungen carry a single amount line instead of the positions.
    const source = anz.anzahlungProzent ? anz.positionen : off?.positionen;
    if (!source?.length) { showToast('Keine Positionen für die Schlussrechnung gefunden', 'error'); return; }
    const pos = source.map((p) => (p.typ === 'material' ? (({ bestellt, ...m }) => m)(p) : p));
    const nr = off ? offerteNr(off) : undefined;
    const anzBetrag = parseFloat(anz.totalBetrag ?? '') || 0;
    const t = computeRechnungTotals(pos, undefined, false, undefined, anzBetrag);
    await addRechnung({
      customerId: anz.customerId,
      vehicleId: anz.vehicleId,
      offertId: anz.offertId,
      art: 'schluss',
      anzahlungRechnungId: anz.id,
      anzahlungRechnungNumber: anz.rechnungNumber,
      anzahlungBetrag: anzBetrag.toFixed(2),
      offertNr: nr,
      titel: nr ? `Schlussrechnung – Offerte #${nr}` : 'Schlussrechnung',
      positionen: pos,
      notizen: `Positionen gemäss Offerte / Auftragsbestätigung${nr ? ` Nr. ${nr}` : ''}. Die Anzahlung gemäss Anzahlungsrechnung #${anz.rechnungNumber} ist abgezogen.`,
      zahlungsFrist: '10',
      // Same basis as the Anzahlungsrechnung, so the Restbetrag matches exactly.
      kleinteilManuell: false,
      totalBetrag: t.rechnungstotal.toFixed(2),
      totalArbeit: t.totalArbeit.toFixed(2),
      totalMaterial: t.totalMaterial.toFixed(2),
      totalZE: t.totalZE,
    });
    setSelOff(null);
    setSelR(null);
    setTab('schlussrechnungen');
  }
  /** Active (not cancelled) Anzahlungsrechnungen of an Offerte, newest first. */
  const anzahlungenFor = (offertId: string) => rechnungen
    .filter((r) => r.art === 'anzahlung' && r.offertId === offertId && r.status !== 'storniert')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const schlussrechnungFor = (anzId: string) =>
    rechnungen.find((r) => r.art === 'schluss' && r.anzahlungRechnungId === anzId && r.status !== 'storniert');
  async function handleCreateAuftragFromOfferte(offerte: Offerte, acceptedIndices: number[]) {
    // Copy every accepted position individually — no grouping or merging
    const positions = (offerte.positionen ?? []).filter((_, i) => acceptedIndices.includes(i));
    const offerteLabel = offerte.titel
      ? `Offerte #${offerteNr(offerte)}: ${offerte.titel}`
      : `Offerte #${offerteNr(offerte)}`;
    // Each accepted arbeit description becomes its own beanstandung entry
    const arbeitBeans = positions
      .filter((p) => p.typ === 'arbeit')
      .map((p) => p.beschreibung)
      .filter(Boolean);
    await addOrder({
      customerId: offerte.customerId,
      vehicleId: offerte.vehicleId,
      beanstandungen: [offerteLabel, ...arbeitBeans],
      notizen: ohneMaterialHinweis(offerte.notizen),
      positionen: positions,
      offertId: offerte.id,
    });
    setSelOff(null);
    setTab('auftraege');
  }

  async function handleCreateRechnungFromOfferte(offerte: Offerte, acceptedIndices: number[]) {
    // Copy every accepted position individually — no grouping or merging
    const positions = (offerte.positionen ?? []).filter((_, i) => acceptedIndices.includes(i));
    const { totalArbeit, totalMaterial, totalZE } = sumPositions(positions);
    await addRechnung({
      customerId: offerte.customerId,
      vehicleId: offerte.vehicleId,
      // Links it to the Auftrag created from the same Offerte (rechnungenZuAuftrag).
      offertId: offerte.id,
      versendetAm: versandAusAuftrag(offerte.id),
      titel: offerte.titel,
      positionen: positions,
      notizen: ohneMaterialHinweis(offerte.notizen),
      zahlungsFrist: '10',
      totalBetrag: (totalArbeit + totalMaterial).toFixed(2),
      totalArbeit: totalArbeit.toFixed(2),
      totalMaterial: totalMaterial.toFixed(2),
      totalZE,
    });
    setSelOff(null);
    setTab('rechnungen');
  }

  /* ── Teile-Import handlers ── */
  async function handleAddImportedPartToOfferte(offerteId: string, position: MaterialPosition) {
    const off = offerten.find((o) => o.id === offerteId);
    if (!off) return;
    // ZE stored for this part and vehicle, if any (a Materialofferte carries none).
    const ze = !position.art && !position.ze && off.art !== 'material' ? zeFuer(zeEintraege, 'material', position.beschreibung, docVehicle(off))?.ze : undefined;
    const positionen = [...(off.positionen ?? []), ze ? { ...position, ze } : position];
    const t = sumPositions(positionen);
    await updateOfferte({ ...off, positionen, totalArbeit: t.totalArbeit.toFixed(2), totalMaterial: t.totalMaterial.toFixed(2), totalBetrag: t.total.toFixed(2), totalZE: t.totalZE });
    // A converted foreign price says so, so the user can sanity-check the EK.
    const fx = position.ekHinweis ? ` EK CHF ${position.ek} umgerechnet aus ${position.ekHinweis}.` : '';
    showToast(`Teil erfolgreich zu Offerte #${offerteNr(off)} hinzugefügt!${fx}`, 'success', fx ? 6000 : undefined);
  }
  function handleStartNewOfferteFromImport(position: MaterialPosition, customerId?: string) {
    setPrefillMat(position);
    setPrefillCid(customerId);
    setImportPayload(null);
    setShowNOff(true);
  }

  /* ── Rechnung handlers ── */
  async function handleUpdateRechnung(upd: Rechnung) {
    await updateRechnung(upd);
    // Functional: a save flushed while the sheet closes must not reopen it.
    setSelR((p) => (p?.id === upd.id ? upd : p));
  }
  /** Auto-save of the Rechnung form, like handleSaveOfferte. */
  async function handleSaveRechnung(data: Omit<Rechnung, 'id' | 'status' | 'createdAt'>, existing?: Rechnung, autoNummer = false): Promise<Rechnung> {
    if (!existing) {
      const { rechnungNumber, ...rest } = data;
      const created = await addRechnung(rest, autoNummer ? undefined : { rechnungNumber });
      if (!created) throw new Error('Rechnung konnte nicht gespeichert werden');
      return created;
    }
    const updated: Rechnung = { ...existing, ...data };
    await updateRechnung(updated);
    setEditR((p) => (p?.id === updated.id ? updated : p));
    // Schlussrechnungen deducting this Anzahlung keep its number as a snapshot.
    const alt = existing.rechnungNumber, neu = updated.rechnungNumber;
    if (existing.art === 'anzahlung' && alt !== neu) {
      for (const s of rechnungen.filter((x) => x.anzahlungRechnungId === existing.id)) {
        await updateRechnung({
          ...s,
          anzahlungRechnungNumber: neu,
          notizen: ersetzeNummer(s.notizen, ANZAHLUNG_REF, String(alt), String(neu)),
        });
      }
    }
    return updated;
  }
  async function handleDeleteRechnung(id: string) {
    await deleteRechnung(id); setSelR(null);
  }

  /* PDF-Import: the read data becomes a draft that opens in the edit form for review. */
  async function handlePdfImported(result: PdfImportResult, ziel: PdfImportZiel, filename: string) {
    const positionen = toPositionen(result);
    if (!positionen.length) throw new Error('Im PDF wurden keine Positionen erkannt');
    const customerId = findKunde(result.kunde, customers)?.id ?? await addCustomer(neuerKunde(result.kunde));
    const titel = importTitel(result, filename);
    let total: number;
    if (ziel === 'offerte') {
      const t = sumPositions(positionen);
      total = t.total;
      const created = await addOfferte({
        customerId, titel, positionen,
        notizen: result.notizen.trim() || undefined,
        zahlungsziel: '10',
        totalBetrag: t.total.toFixed(2), totalArbeit: t.totalArbeit.toFixed(2),
        totalMaterial: t.totalMaterial.toFixed(2), totalZE: t.totalZE,
      });
      setPdfImport(null); setTab('offerten'); setEditOff(created);
    } else {
      // No automatic Kleinteilepauschale: the PDF's positions are taken as they are.
      const t = computeRechnungTotals(positionen, undefined, false);
      total = t.rechnungstotal;
      const created = await addRechnung({
        customerId, titel, positionen,
        notizen: result.notizen.trim() || undefined,
        zahlungsFrist: '10', kleinteilManuell: false,
        totalBetrag: t.rechnungstotal.toFixed(2), totalArbeit: t.totalArbeit.toFixed(2),
        totalMaterial: t.totalMaterial.toFixed(2), totalZE: t.totalZE,
      });
      if (!created) throw new Error('Rechnung konnte nicht gespeichert werden');
      setPdfImport(null); setTab('rechnungen'); setEditR(created);
    }
    // MWST, Rabatte or missed lines make the totals differ — point it out for the review.
    if (result.gesamttotal > 0 && Math.abs(result.gesamttotal - total) > 0.05) {
      showToast(`Total im PDF CHF ${result.gesamttotal.toFixed(2)}, Positionen ergeben CHF ${total.toFixed(2)} – bitte prüfen`, 'info');
    }
  }

  return (
    <div className={`app-shell${isDesktop ? ' is-desktop' : ''}`} style={{ minHeight: '100dvh', paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}>
      {sessionExpired && <ReauthModal email={userEmail} onResolved={updateToken} />}

      <NavBar syncStatus={syncStatus} todosCount={todos.length} offerten={offerten} customers={customers} onMenuToggle={isDesktop ? undefined : () => setSidebarOpen((p) => !p)} onLogoClick={() => setTab('dashboard')} />

      <Sidebar
        open={sidebarOpen}
        docked={isDesktop}
        activeTab={tab}
        onTabChange={setTab}
        onClose={() => setSidebarOpen(false)}
        onLogout={handleLogout}
      />

      <main className="app-main">
        {tab === 'dashboard'   && <Dashboard customers={customers} orders={orders} rechnungen={rechnungen} onOrderClick={(o) => { setSelOInEdit(false); setSelO(o); }} />}
        {tab === 'auftraege'   && <OrderList orders={orders} rechnungen={rechnungen} customers={customers} onOrderClick={(o) => { setSelOInEdit(false); setSelO(o); }} onEditClick={(o) => { setSelOInEdit(true); setSelO(o); }} onNew={() => { setNewOCid(null); setShowNO(true); }} />}
        {tab === 'offerten'    && <OfferteList offerten={offerten} customers={customers} onOfferteClick={setSelOff} onEdit={(off) => setEditOff(off)} onNew={() => setShowNOff(true)} onImportPdf={() => setPdfImport('offerte')} />}
        {tab === 'materialofferten'       && <OfferteList key="material" variant="material" offerten={offerten} customers={customers} onOfferteClick={setSelOff} onEdit={(off) => setEditOff(off)} onNew={() => setShowNOff(true)} />}
        {tab === 'auftragsbestaetigungen' && <OfferteList key="ab" variant="ab" offerten={offerten} customers={customers} onOfferteClick={setSelOff} onEdit={(off) => setEditOff(off)} onNew={() => setShowNOff(true)} />}
        {tab === 'rechnungen'  && <RechnungenList rechnungen={rechnungen} customers={customers} onRechnungClick={setSelR} onEdit={(r) => setEditR(r)} onNew={() => setShowNR(true)} onImportPdf={() => setPdfImport('rechnung')} />}
        {tab === 'anzahlungsrechnungen' && <RechnungenList key="anzahlung" variant="anzahlung" rechnungen={rechnungen.map((r) => withOffertePositionen(r, offerten))} customers={customers} onRechnungClick={setSelR} onEdit={(r) => setEditR(r)} />}
        {tab === 'schlussrechnungen' && <RechnungenList key="schluss" variant="schluss" rechnungen={rechnungen} customers={customers} onRechnungClick={setSelR} onEdit={(r) => setEditR(r)} />}
        {tab === 'kunden'      && <CustomerList customers={customers} orders={orders} onCustomerClick={setSelC} onNew={() => setShowNC(true)} />}
        {tab === 'statistiken'   && <StatistikDashboard orders={orders} offerten={offerten} rechnungen={rechnungen} customers={customers} />}
        {tab === 'einstellungen' && (
          <SettingsView
            syncStatus={syncStatus}
            userEmail={userEmail}
          />
        )}
      </main>

      {/* FAB context menu backdrop */}
      {fabOpen && <div onClick={() => setFabOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 498 }} />}
      {fabOpen && (
        <div className="context-menu" style={{ bottom: 'calc(68px + env(safe-area-inset-bottom))', right: 16 }}>
          <button className="context-item" onClick={() => { setShowNC(true); setFabOpen(false); }}>
            <span>Neuer Kunde</span><span className="context-item-icon"><SFPerson /></span>
          </button>
          <button className="context-item" onClick={() => { setNewOCid(null); setShowNO(true); setFabOpen(false); }}>
            <span>Neuer Auftrag</span><span className="context-item-icon"><SFWrench /></span>
          </button>
          <button className="context-item" onClick={() => { setShowNOff(true); setFabOpen(false); }}>
            <span>Neue Offerte</span><span className="context-item-icon"><SFDoc /></span>
          </button>
          <button className="context-item" onClick={() => { setShowNR(true); setFabOpen(false); }}>
            <span>Neue Rechnung</span><span className="context-item-icon"><SFReceipt /></span>
          </button>
        </div>
      )}

      <TabBar activeTab={tab} onTabChange={setTab} fabOpen={fabOpen} onFabToggle={() => setFabOpen((p) => !p)} />

      {/* ── Sheets ── */}
      {afterSave && !showNO && (() => {
        const c = customers.find((x) => x.id === afterSave);
        return (
          <Sheet title="Kunde gespeichert" onClose={() => setAfterSave(null)}>
            <div style={{ textAlign: 'center', padding: '12px 0 24px' }}>
              <div style={{ fontSize: 52, marginBottom: 12 }}>✅</div>
              <p className="sf-body" style={{ color: 'var(--label2)', marginBottom: 24 }}>
                Möchtest du direkt einen Auftrag für {c?.vorname ?? ''} {c?.nachname ?? ''} erstellen?
              </p>
            </div>
            <button onClick={() => { setNewOCid(afterSave); setShowNO(true); }} className="btn-system" style={{ marginBottom: 12 }}>Auftrag erstellen</button>
            <button onClick={() => setAfterSave(null)} className="btn-system btn-secondary">Später</button>
          </Sheet>
        );
      })()}

      {showNO && (
        <Sheet title="Neuer Auftrag" onClose={() => { setShowNO(false); setNewOCid(null); }}
          barRight={<button onClick={() => { setShowNO(false); setNewOCid(null); }} className="bar-btn" style={{ color: 'var(--label2)' }}>Abbrechen</button>}>
          <OrderForm customers={customers} customerId={newOCid ?? undefined} nummerVorschlag={naechsteOrderNr} onSave={handleAddOrder} onCancel={() => { setShowNO(false); setNewOCid(null); }} />
        </Sheet>
      )}

      {showNC && (
        <Sheet title="Neuer Kunde" onClose={() => setShowNC(false)}
          barRight={<button onClick={() => setShowNC(false)} className="bar-btn" style={{ color: 'var(--label2)' }}>Abbrechen</button>}>
          <CustomerForm onSave={handleAddCustomer} onCancel={() => setShowNC(false)} />
        </Sheet>
      )}

      {showNOff && (() => {
        const closeNOff = () => { setShowNOff(false); setPrefillMat(null); setPrefillCid(undefined); };
        return (
          <Sheet title="Neue Offerte" onClose={closeNOff} full>
            <OfferteForm
              customers={customers}
              onSave={handleSaveOfferte}
              onDone={(saved) => { closeNOff(); if (saved) setTab('offerten'); }}
              prefillMaterial={prefillMat ?? undefined}
              prefillCustomerId={prefillCid}
              nummerVorschlag={naechsteOffertNr}
              nummerVergeben={offertNrVergeben()}
            />
          </Sheet>
        );
      })()}

      {importPayload && (
        <Sheet title="Teil importieren" onClose={() => setImportPayload(null)}
          barRight={<button onClick={() => setImportPayload(null)} className="bar-btn" style={{ color: 'var(--label2)' }}>Abbrechen</button>}>
          <ImportPartSheet
            payload={importPayload}
            customers={customers}
            offerten={offerten}
            defaultOfferteId={importTargetId}
            onClose={() => setImportPayload(null)}
            onAddToOfferte={handleAddImportedPartToOfferte}
            onStartNewOfferte={handleStartNewOfferteFromImport}
            onSaveToCatalog={addMaterial}
          />
        </Sheet>
      )}

      {showNR && (
        <Sheet title="Neue Rechnung" onClose={() => setShowNR(false)} barRight={<SheetClose onClick={() => setShowNR(false)} />} full>
          <RechnungForm customers={customers} orders={orders} offerten={offerten} onSave={handleSaveRechnung} onDone={(saved) => { setShowNR(false); if (saved) setTab('rechnungen'); }} nummerVorschlag={naechsteRechnungNr} nummerVergeben={rechnungNrVergeben()} />
        </Sheet>
      )}

      {selOff && (
        <OfferteDetail
          key={selOff.id}
          offerte={selOff}
          customer={docKunde(selOff)}
          onClose={() => setSelOff(null)}
          onUpdate={handleUpdateOfferte}
          onDelete={handleDeleteOfferte}
          onEdit={(off) => { setSelOff(null); setEditOff(off); }}
          onDuplicate={handleDuplicateOfferte}
          onCreateAuftrag={handleCreateAuftragFromOfferte}
          onCreateRechnung={handleCreateRechnungFromOfferte}
          onCreateMaterialofferte={handleCreateMaterialofferte}
          onCreateAnzahlung={handleCreateAnzahlung}
          anzahlung={anzahlungenFor(selOff.id)[0]}
          schlussrechnungNumber={(() => { const a = anzahlungenFor(selOff.id)[0]; return a ? schlussrechnungFor(a.id)?.rechnungNumber : undefined; })()}
          onCreateSchlussrechnung={handleCreateSchlussrechnung}
          onShowAb={() => setTab('auftragsbestaetigungen')}
          view={tab === 'auftragsbestaetigungen' ? 'ab' : undefined}
        />
      )}

      {editOff && (
        <Sheet title={`Offerte #${offerteNr(editOff)} bearbeiten`} onClose={() => setEditOff(null)} full>
          <ActiveOfferteBanner offerte={editOff} customer={docKunde(editOff)} />
          <OfferteForm key={editOff.id} customers={customers} initial={editOff} onSave={handleSaveOfferte} onDone={(saved) => { setEditOff(null); if (saved) setSelOff(saved); }} nummerVorschlag={editOff.offertNumber} nummerVergeben={offertNrVergeben(editOff)} />
        </Sheet>
      )}

      {selR && (
        <RechnungDetail
          rechnung={withOffertePositionen(selR, offerten)}
          customer={docKunde(selR)}
          onClose={() => setSelR(null)}
          onUpdate={handleUpdateRechnung}
          onDelete={handleDeleteRechnung}
          onEdit={(r) => { setSelR(null); setEditR(r); }}
          onCreateSchlussrechnung={handleCreateSchlussrechnung}
          schlussrechnungNumber={schlussrechnungFor(selR.id)?.rechnungNumber}
        />
      )}

      {pdfImport && token && (
        <Sheet title="PDF importieren" onClose={() => setPdfImport(null)}>
          <PdfImportSheet token={token} defaultZiel={pdfImport} onImported={handlePdfImported} />
        </Sheet>
      )}

      {editR && (
        <Sheet title={`Rechnung #${editR.rechnungNumber} bearbeiten`} onClose={() => setEditR(null)} barRight={<SheetClose onClick={() => setEditR(null)} />} full>
          <RechnungForm customers={customers} orders={orders} offerten={offerten} initial={editR} onSave={handleSaveRechnung} onDone={(saved) => { setEditR(null); if (saved) setSelR(saved); }} nummerVorschlag={editR.rechnungNumber} nummerVergeben={rechnungNrVergeben(editR)} />
        </Sheet>
      )}

      {selC && !selO && (
        <CustomerDetail
          customer={selC} orders={orders} rechnungen={rechnungen}
          onClose={() => setSelC(null)}
          onEdit={() => setEditC(selC)}
          onNewOrder={() => { setNewOCid(selC.id); setShowNO(true); setSelC(null); }}
          onOrderClick={(o) => { setSelO(o); setSelC(null); }}
          onOfferteAusWartungsplan={handleOfferteAusWartungsplan}
          onDelete={() => handleDeleteCustomer(selC.id)}
        />
      )}

      {editC && (
        <Sheet title="Kunde bearbeiten" onClose={() => setEditC(null)}
          barRight={<button onClick={() => setEditC(null)} className="bar-btn" style={{ color: 'var(--label2)' }}>Abbrechen</button>}>
          <CustomerForm
            initial={editC}
            onSave={async (data) => { await updateCustomer(editC.id, data); setEditC(null); }}
            onCancel={() => setEditC(null)}
          />
        </Sheet>
      )}

      {selO && (
        <OrderDetail
          order={selO}
          rechnungen={rechnungen}
          customer={docKunde(selO)}
          onClose={() => { setSelO(null); setSelOInEdit(false); }}
          onUpdate={handleUpdateOrder}
          onVersand={handleAuftragVersand}
          onDelete={handleDeleteOrder}
          defaultEdit={selOInEdit}
        />
      )}

      {updateAvailable && <UpdateBanner />}
    </div>
  );
}
