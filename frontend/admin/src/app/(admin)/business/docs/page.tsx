'use client';

/**
 * IB Commission System — admin reference / explainer.
 * One source of truth for how the IB engine actually calculates and
 * splits commission. Includes a "Download PDF" button so the operator
 * can share a printed copy with partners or a new admin.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  ArrowLeft, Download, Loader2, Receipt, GitBranch, DollarSign,
  Percent, CheckCircle2, Clock, UserPlus, TrendingUp, Settings,
} from 'lucide-react';

export default function IBDocsPage() {
  const router = useRouter();
  const [generating, setGenerating] = useState(false);

  const handleDownload = async () => {
    setGenerating(true);
    try {
      const [{ default: jsPDF }, autoTableMod] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const autoTable = (autoTableMod as any).default || (autoTableMod as any);
      const doc = new jsPDF({ unit: 'pt', format: 'a4' });

      const PAGE_W = doc.internal.pageSize.getWidth();
      let y = 48;

      // Logo (optional)
      try {
        const r = await fetch('/swisscresta-logo.png');
        const blob = await r.blob();
        const data: string = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result as string);
          fr.onerror = reject;
          fr.readAsDataURL(blob);
        });
        const props = doc.getImageProperties(data);
        const w = 140;
        const h = w * (props.height / props.width);
        doc.addImage(data, 'PNG', (PAGE_W - w) / 2, y, w, h);
        y += h + 20;
      } catch { y += 10; }

      doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
      doc.text('IB Commission System', PAGE_W / 2, y, { align: 'center' }); y += 20;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(110);
      doc.text('Admin reference — how plans, MLM distribution and payouts work.', PAGE_W / 2, y, { align: 'center' });
      doc.setTextColor(0); y += 24;

      const section = (title: string) => {
        if (y > 760) { doc.addPage(); y = 50; }
        doc.setFillColor(245, 245, 245);
        doc.rect(36, y - 10, PAGE_W - 72, 20, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
        doc.text(title, 44, y + 4);
        y += 24;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
      };

      const para = (text: string) => {
        const lines = doc.splitTextToSize(text, PAGE_W - 80);
        for (const line of lines) {
          if (y > 780) { doc.addPage(); y = 50; }
          doc.text(line, 40, y); y += 14;
        }
        y += 4;
      };

      // ── 1. Flow ──────────────────────────────────────────
      section('1. End-to-end flow');
      para('Trader signs up with an IB\'s referral code. A row is written to the referrals table linking the trader to the IB\'s ib_profiles.id.');
      para('When the trader opens a trade and the order fills, the gateway calls distribute_ib_commission(). The function (a) looks up the trader\'s direct IB, (b) decides which rates apply, (c) computes total commission, (d) walks up the IB chain and writes one ib_commissions row per level — all with status=\'pending\'.');
      para('The engine NEVER credits an IB\'s account directly. The commission sits as pending until an admin releases it from Business → Introducing Brokers → Payouts tab. On release, status flips to paid, the IB\'s trading-account balance is credited, and an audit log row is written.');

      // ── 2. Rate math ──────────────────────────────────────
      section('2. How much commission per trade');
      para('Three rate types that ADD up on every filled trade:');
      autoTable(doc, {
        startY: y, theme: 'grid',
        head: [['Rate', 'Formula', 'Example (0.3 lots)']],
        body: [
          ['commission_per_lot',   'rate × lots',                 '$5 × 0.3 = $1.50'],
          ['commission_per_trade', 'flat per fill',               '$0.50 (one-off)'],
          ['spread_share_pct',    '% of spread markup captured', '10% of $2.00 = $0.20'],
          ['Total',               'sum of the three',            '$2.20'],
        ],
        styles: { fontSize: 9, cellPadding: 5 },
        headStyles: { fillColor: [230, 230, 230], textColor: 0 },
        margin: { left: 40, right: 40 },
      });
      y = (doc as any).lastAutoTable.finalY + 14;
      para('Separately: a plan can carry cpa_per_deposit (one-time payout the first time the referred user deposits). Not tied to trade count.');

      // ── 3. Rate precedence ────────────────────────────────
      section('3. Which rate applies — priority');
      para('The engine resolves rates in this strict order:');
      autoTable(doc, {
        startY: y, theme: 'grid',
        head: [['Order', 'Source', 'Overrides?']],
        body: [
          ['1', 'ibprofiles.custom_commission_per_lot (set on IB detail page)', 'Beats plan per-lot'],
          ['2', 'Plan assigned to the IB (via commission_plan_id)',             'Normal path'],
          ['3', 'Plan with is_default = true',                                   'Fallback if IB has no plan'],
          ['4', 'Hardcoded $0 (no plan at all → no payout)',                     'Safety net'],
        ],
        styles: { fontSize: 9, cellPadding: 5 },
        headStyles: { fillColor: [230, 230, 230], textColor: 0 },
        margin: { left: 40, right: 40 },
      });
      y = (doc as any).lastAutoTable.finalY + 14;

      // ── 4. MLM distribution ──────────────────────────────
      section('4. MLM distribution — how total splits across the upline');
      para('Each plan stores mlm_distribution as an array of percentages. The engine walks from the direct IB upward through parent_ib_id, slicing total_commission by each percentage.');
      para('Default: [40, 25, 15, 10, 10] over 5 levels — direct IB gets 40%, their referrer gets 25%, up the chain to L5. If the chain runs out before the array does, the remaining levels are simply skipped (no re-distribution).');
      autoTable(doc, {
        startY: y, theme: 'grid',
        head: [['Level', '% Share', 'From $10 total']],
        body: [
          ['L1 — Direct IB (who referred the trader)', '40%', '$4.00'],
          ['L2 — L1\'s parent IB',                     '25%', '$2.50'],
          ['L3 — L2\'s parent IB',                     '15%', '$1.50'],
          ['L4 — L3\'s parent IB',                     '10%', '$1.00'],
          ['L5 — L4\'s parent IB',                     '10%', '$1.00'],
          ['Platform retains',                         '0%',  '$0.00 (sum = 100%)'],
        ],
        styles: { fontSize: 9, cellPadding: 5 },
        headStyles: { fillColor: [230, 230, 230], textColor: 0 },
        margin: { left: 40, right: 40 },
      });
      y = (doc as any).lastAutoTable.finalY + 14;
      para('Totals under 100% are allowed — the remainder stays with the platform. Totals over 100% are rejected by the admin UI.');

      // ── 5. Payout flow ────────────────────────────────────
      section('5. From pending to paid');
      para('Every row written by the engine is pending. Nothing moves money automatically — this is deliberate so an admin reviews before releasing.');
      autoTable(doc, {
        startY: y, theme: 'grid',
        head: [['Status', 'What it means']],
        body: [
          ['pending',  'Engine wrote this row; no money has moved. Visible on IB detail page.'],
          ['paid',     'Admin released via Payouts tab; IB\'s trading-account balance was credited.'],
          ['rejected', 'Admin voided this row; nothing was credited.'],
        ],
        styles: { fontSize: 9, cellPadding: 5 },
        headStyles: { fillColor: [230, 230, 230], textColor: 0 },
        margin: { left: 40, right: 40 },
      });
      y = (doc as any).lastAutoTable.finalY + 14;

      // ── 6. Admin surface map ─────────────────────────────
      section('6. Where to manage what');
      autoTable(doc, {
        startY: y, theme: 'grid',
        head: [['Admin surface', 'What it does']],
        body: [
          ['Business → Commission Plans',             'Create / edit / delete plans. Each plan owns its rates + MLM + CPA.'],
          ['Business → Introducing Brokers → row click', 'Full per-IB commission history, source trader attribution, date range, PDF export.'],
          ['Business → Introducing Brokers → Payouts tab', 'Release pending commissions (status → paid, money credited).'],
          ['Business → Master IBs → row click',        'Master IB history (shares the same ledger — different role flag).'],
          ['IB detail → Edit IB Commission',           'Assign a plan, set custom override rates (bypass plan rates).'],
        ],
        styles: { fontSize: 9, cellPadding: 5 },
        headStyles: { fillColor: [230, 230, 230], textColor: 0 },
        margin: { left: 40, right: 40 },
      });
      y = (doc as any).lastAutoTable.finalY + 14;

      // ── 7. Example walkthrough ───────────────────────────
      section('7. Worked example — trader opens 2 lots EURUSD under "standard" plan');
      para('Standard plan: per_lot = $5, per_trade = $0, spread_share = 0%, mlm = [40, 25, 15, 10, 10].');
      para('Trader is referred by IB-A. IB-A was referred by IB-B. IB-B was referred by IB-C. No L4 or L5.');
      autoTable(doc, {
        startY: y, theme: 'grid',
        head: [['Step', 'Value']],
        body: [
          ['per_lot × lots',  '$5 × 2 = $10.00'],
          ['per_trade',       '$0.00'],
          ['spread_share',    '$0.00'],
          ['TOTAL commission','$10.00'],
          ['L1 → IB-A (40%)', '$4.00  (status = pending)'],
          ['L2 → IB-B (25%)', '$2.50  (status = pending)'],
          ['L3 → IB-C (15%)', '$1.50  (status = pending)'],
          ['L4, L5',          'skipped — chain ends at IB-C'],
          ['Platform retains','$2.00  (10% + 10% not paid out)'],
        ],
        styles: { fontSize: 9, cellPadding: 5 },
        headStyles: { fillColor: [230, 230, 230], textColor: 0 },
        margin: { left: 40, right: 40 },
      });
      y = (doc as any).lastAutoTable.finalY + 14;
      para('Later, admin opens the Payouts tab, sees IB-A has $4.00 pending, clicks Approve. The $4.00 row flips to paid, IB-A\'s live trading-account balance goes up by $4.00, and the action is written to audit_logs.');

      // Footer: generated stamp
      if (y > 760) { doc.addPage(); y = 50; }
      doc.setFontSize(8); doc.setTextColor(140);
      doc.text(`Generated ${new Date().toLocaleString()} — this document reflects the live engine code.`, 40, 820);

      doc.save(`ib-commission-system-${new Date().toISOString().slice(0, 10)}.pdf`);
      toast.success('PDF downloaded');
    } catch (e: any) {
      toast.error(e?.message || 'Failed to generate PDF');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <button
          onClick={() => router.push('/business')}
          className="inline-flex items-center gap-1.5 text-xs text-text-tertiary hover:text-text-primary"
        >
          <ArrowLeft size={13} /> Back to Business
        </button>
        <button
          onClick={handleDownload}
          disabled={generating}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-fast disabled:opacity-50"
        >
          {generating ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
          {generating ? 'Generating…' : 'Download PDF'}
        </button>
      </div>

      <div className="bg-bg-secondary border border-border-primary rounded-md p-6 space-y-6">
        <div>
          <h1 className="text-lg font-semibold text-text-primary">IB Commission System</h1>
          <p className="text-xxs text-text-tertiary mt-0.5">How plans, MLM distribution and payouts actually work.</p>
        </div>

        <Section icon={<UserPlus size={14} />} title="1. End-to-end flow">
          <p>Trader signs up with an IB's referral code → row written to <code>referrals</code> linking trader to IB.</p>
          <p>When the trader opens a trade and it fills, the gateway calls <code>distribute_ib_commission()</code>. The function looks up the direct IB, decides which rates apply, computes the total, walks up the chain, and writes one <code>ib_commissions</code> row per level — all <b>status=pending</b>.</p>
          <p>Nothing credits automatically. Admin releases from <b>Business → Introducing Brokers → Payouts</b>. On release the row flips to <code>paid</code>, the IB's trading-account balance is credited, and an audit row is written.</p>
        </Section>

        <Section icon={<DollarSign size={14} />} title="2. How much commission per trade">
          <p>Three rate types that <b>ADD up</b> per filled trade:</p>
          <table className="w-full text-xs mt-2 border border-border-primary rounded-md overflow-hidden">
            <thead className="bg-bg-tertiary/40 text-text-tertiary uppercase tracking-wide text-xxs">
              <tr>
                <th className="text-left px-3 py-2">Field</th>
                <th className="text-left px-3 py-2">Formula</th>
                <th className="text-left px-3 py-2">Example (0.3 lots)</th>
              </tr>
            </thead>
            <tbody className="font-mono text-xxs">
              <tr className="border-t border-border-primary/50"><td className="px-3 py-2">commission_per_lot</td><td className="px-3 py-2">rate × lots</td><td className="px-3 py-2">$5 × 0.3 = $1.50</td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-2">commission_per_trade</td><td className="px-3 py-2">flat per fill</td><td className="px-3 py-2">$0.50 (one-off)</td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-2">spread_share_pct</td><td className="px-3 py-2">% of spread markup captured</td><td className="px-3 py-2">10% of $2.00 = $0.20</td></tr>
              <tr className="border-t border-border-primary/50 bg-bg-tertiary/30 font-semibold"><td className="px-3 py-2">Total</td><td className="px-3 py-2">sum of all three</td><td className="px-3 py-2">$2.20</td></tr>
            </tbody>
          </table>
          <p className="mt-2"><b>CPA</b> (<code>cpa_per_deposit</code>) is separate — a one-time bonus the first time the referred user deposits, not tied to trades.</p>
        </Section>

        <Section icon={<Settings size={14} />} title="3. Which rate applies — priority">
          <ol className="list-decimal list-inside space-y-1 text-xs">
            <li>IB's own <code>custom_commission_per_lot</code> / <code>_per_trade</code> (set on IB detail page) → <b>beats</b> plan rates</li>
            <li>Plan assigned to the IB via <code>commission_plan_id</code></li>
            <li>Plan with <code>is_default = true</code> → fallback if the IB has no plan</li>
            <li>Hardcoded $0 — no plan anywhere → no payout</li>
          </ol>
        </Section>

        <Section icon={<GitBranch size={14} />} title="4. MLM distribution — how total splits across the upline">
          <p>Each plan stores <code>mlm_distribution</code> — array of % per level. Engine walks from direct IB upward via <code>parent_ib_id</code>, slicing the total.</p>
          <p>Default: <code>[40, 25, 15, 10, 10]</code> — direct IB 40%, their referrer 25%, up to L5. Chain shorter than the array? Remaining levels are skipped (no re-distribution).</p>
          <p>Totals <b>under</b> 100% are allowed — the remainder stays with the platform. Totals <b>over</b> 100% are rejected by the admin UI.</p>
        </Section>

        <Section icon={<Clock size={14} />} title="5. From pending to paid">
          <table className="w-full text-xs mt-2 border border-border-primary rounded-md overflow-hidden">
            <thead className="bg-bg-tertiary/40 text-text-tertiary uppercase tracking-wide text-xxs">
              <tr><th className="text-left px-3 py-2">Status</th><th className="text-left px-3 py-2">Meaning</th></tr>
            </thead>
            <tbody className="text-xxs">
              <tr className="border-t border-border-primary/50"><td className="px-3 py-2"><span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning/15 text-warning"><Clock size={10}/> pending</span></td><td className="px-3 py-2">Engine wrote this row — no money has moved yet.</td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-2"><span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-success/15 text-success"><CheckCircle2 size={10}/> paid</span></td><td className="px-3 py-2">Admin released; IB's trading-account balance credited.</td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-2"><span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-danger/15 text-danger">rejected</span></td><td className="px-3 py-2">Admin voided; nothing credited.</td></tr>
            </tbody>
          </table>
        </Section>

        <Section icon={<Receipt size={14} />} title="6. Where to manage what">
          <ul className="space-y-1 text-xs">
            <li>• <b>Business → Commission Plans</b> — create / edit / delete plans. Each owns rates + MLM + CPA.</li>
            <li>• <b>Business → Introducing Brokers → click a row</b> — full history, source trader attribution, date filter, PDF export.</li>
            <li>• <b>Business → Introducing Brokers → Payouts tab</b> — release pending commissions.</li>
            <li>• <b>Business → Master IBs → click a row</b> — same ledger, different role flag.</li>
            <li>• <b>IB detail → Edit IB Commission</b> — assign a plan, set a per-IB override.</li>
          </ul>
        </Section>

        <Section icon={<TrendingUp size={14} />} title="7. Worked example">
          <p>"standard" plan: <code>per_lot=$5, mlm=[40,25,15,10,10]</code>. Trader opens <b>2 lots</b> EURUSD. Trader was referred by IB-A, IB-A by IB-B, IB-B by IB-C. No L4 / L5.</p>
          <table className="w-full text-xs mt-2 border border-border-primary rounded-md overflow-hidden font-mono">
            <tbody className="text-xxs">
              <tr><td className="px-3 py-1.5">per_lot × lots</td><td className="px-3 py-1.5">$5 × 2 = <b>$10.00</b></td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-1.5">per_trade</td><td className="px-3 py-1.5">$0.00</td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-1.5">spread_share</td><td className="px-3 py-1.5">$0.00</td></tr>
              <tr className="border-t border-border-primary/50 bg-bg-tertiary/30 font-bold"><td className="px-3 py-1.5">TOTAL commission</td><td className="px-3 py-1.5">$10.00</td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-1.5">L1 → IB-A (40%)</td><td className="px-3 py-1.5 text-warning">$4.00 pending</td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-1.5">L2 → IB-B (25%)</td><td className="px-3 py-1.5 text-warning">$2.50 pending</td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-1.5">L3 → IB-C (15%)</td><td className="px-3 py-1.5 text-warning">$1.50 pending</td></tr>
              <tr className="border-t border-border-primary/50 text-text-tertiary"><td className="px-3 py-1.5">L4, L5</td><td className="px-3 py-1.5">skipped — chain ends at IB-C</td></tr>
              <tr className="border-t border-border-primary/50"><td className="px-3 py-1.5">Platform retains</td><td className="px-3 py-1.5 text-success">$2.00 (unclaimed 20%)</td></tr>
            </tbody>
          </table>
          <p className="mt-3">Admin opens Payouts tab → sees IB-A has $4.00 pending → clicks Approve → row flips to <code>paid</code>, IB-A's trading-account balance +$4.00, written to <code>audit_logs</code>.</p>
        </Section>
      </div>
    </div>
  );
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-text-primary flex items-center gap-1.5">
        <span className="text-accent">{icon}</span>
        {title}
      </h2>
      <div className="text-xs text-text-secondary space-y-2 leading-relaxed">
        {children}
      </div>
    </section>
  );
}
