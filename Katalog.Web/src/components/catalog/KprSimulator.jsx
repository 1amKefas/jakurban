import { createSignal, createEffect, createMemo, untrack, For, Show } from 'solid-js';
import { formatCompactRupiah, parseSmartRupiahNumber } from '../../services/api';
import { L, t, isEn, isMs } from '../../utils/i18n';

const KPR_PROGRAMS = [
  {
    id: 'btn-fix-3',
    labelId: 'KPR Promo Fix 3 Tahun (6.50%)',
    labelEn: 'KPR Promo Fixed 3 Yrs (6.50%)',
    rate: 6.5
  },
  {
    id: 'btn-fix-5',
    labelId: 'KPR Bunga Fix 5 Tahun (7.25%)',
    labelEn: 'KPR Fixed 5 Yrs (7.25%)',
    rate: 7.25
  },
  {
    id: 'std-effective',
    labelId: 'KPR Bunga Efektif (7.50%)',
    labelEn: 'KPR Effective Rate (7.50%)',
    rate: 7.5
  },
  {
    id: 'syariah-margin',
    labelId: 'KPR Syariah Margin (8.00%)',
    labelEn: 'Sharia KPR Margin (8.00%)',
    rate: 8.0
  }
];

export default function KprSimulator(props) {
  const unitsList = createMemo(() => (Array.isArray(props.units) ? props.units : []));
  const currencyPrefix = () => (isEn() ? 'IDR' : 'Rp');

  const resolveInitialPrice = () => {
    const direct = parseSmartRupiahNumber(props.initialPrice);
    if (direct > 0) return direct;
    const firstUnit = unitsList()[0];
    if (firstUnit) {
      const uPrice = parseSmartRupiahNumber(firstUnit.rawPrice || firstUnit.price);
      if (uPrice > 0) return uPrice;
    }
    return 900000000;
  };

  const [selectedUnitId, setSelectedUnitId] = createSignal(
    props.selectedUnitId || unitsList()[0]?.id || ''
  );
  const [priceNum, setPriceNum] = createSignal(resolveInitialPrice());
  const [isEditingPrice, setIsEditingPrice] = createSignal(false);
  const [rawPriceInput, setRawPriceInput] = createSignal('');
  const [dpPercent, setDpPercent] = createSignal(props.defaultDpPercent ?? 30);
  const [programId, setProgramId] = createSignal(KPR_PROGRAMS[0].id);
  const [tenorYears, setTenorYears] = createSignal(20);
  const [simulatedResult, setSimulatedResult] = createSignal(null);

  const formatInputRupiahText = (num, preserveExact = false) => {
    if (!num || num <= 0) return '0';
    const en = isEn();

    if (preserveExact) {
      if (num >= 1000000000) {
        const valStr = Number((num / 1000000000).toFixed(4)).toString();
        return en ? `${valStr} Billion` : `${valStr.replace('.', ',')} Miliar`;
      }
      if (num >= 1000000) {
        const valStr = Number((num / 1000000).toFixed(2)).toString();
        return en ? `${valStr} Million` : `${valStr.replace('.', ',')} Juta`;
      }
      return num.toLocaleString(en ? 'en-US' : 'id-ID');
    }

    // Hapus prefix "Rp " maupun "IDR " agar tidak pernah tampil dobel ("Rp IDR ...")
    return formatCompactRupiah(num).replace(/^(Rp|IDR)\s+/i, '');
  };

  const dpAmount = createMemo(() => {
    const rawDp = dpPercent();
    const numericDp = rawDp === '' ? 0 : Number(rawDp);
    const pct = Math.min(90, Math.max(0, Number.isNaN(numericDp) ? 0 : numericDp));
    return Math.round((priceNum() * pct) / 100);
  });

  const runCalculation = (
    pVal = priceNum(),
    dpPctVal = dpPercent(),
    progIdVal = programId(),
    tenorVal = tenorYears()
  ) => {
    const cleanPrice = Math.max(0, Number(pVal) || 0);
    const parsedDp = dpPctVal === '' ? 0 : Number(dpPctVal);
    const cleanDpPct = Math.min(90, Math.max(0, Number.isNaN(parsedDp) ? 0 : parsedDp));
    const parsedTenor = tenorVal === '' || Number(tenorVal) <= 0 ? 15 : Number(tenorVal);
    const cleanTenor = Math.min(35, Math.max(1, parsedTenor));
    const prog = KPR_PROGRAMS.find((item) => item.id === progIdVal) || KPR_PROGRAMS[0];

    const dpNominal = Math.round((cleanPrice * cleanDpPct) / 100);
    const loanPrincipal = Math.max(0, cleanPrice - dpNominal);
    const monthlyRate = prog.rate / 100 / 12;
    const totalMonths = cleanTenor * 12;

    let monthlyPayment = 0;
    if (loanPrincipal > 0 && monthlyRate > 0 && totalMonths > 0) {
      const factor = Math.pow(1 + monthlyRate, totalMonths);
      monthlyPayment = Math.round((loanPrincipal * (monthlyRate * factor)) / (factor - 1));
    } else if (loanPrincipal > 0 && totalMonths > 0) {
      monthlyPayment = Math.round(loanPrincipal / totalMonths);
    }

    setSimulatedResult({
      price: cleanPrice,
      dpPercent: cleanDpPct,
      dpNominal,
      loanPrincipal,
      rate: prog.rate,
      tenorYears: cleanTenor,
      monthlyPayment
    });
  };

  // Sinkronisasi ulang HANYA saat properti/unit dari props berubah (untrack programId & tenorYears!)
  createEffect(() => {
    props.projectName;
    props.unitName;
    const units = unitsList();
    const targetPrice = resolveInitialPrice();
    const defaultDp = props.defaultDpPercent ?? 30;

    if (props.selectedUnitId) {
      setSelectedUnitId(props.selectedUnitId);
    } else if (units.length > 0) {
      setSelectedUnitId(units[0].id || units[0].name);
    }

    if (targetPrice > 0) {
      setPriceNum(targetPrice);
      setDpPercent(defaultDp);
      untrack(() => {
        runCalculation(targetPrice, defaultDp, programId(), tenorYears());
      });
    }
  });

  const handleUnitSelectChange = (e) => {
    const val = e.currentTarget.value;
    setSelectedUnitId(val);
    const found = unitsList().find((u) => String(u.id) === String(val) || u.name === val);
    if (found) {
      const uPrice = parseSmartRupiahNumber(found.rawPrice || found.price);
      if (uPrice > 0) {
        setPriceNum(uPrice);
        runCalculation(uPrice, dpPercent(), programId(), tenorYears());
      }
    }
  };

  const handlePriceFocus = () => {
    setIsEditingPrice(true);
    setRawPriceInput(formatInputRupiahText(priceNum(), true));
  };

  const handlePriceInput = (e) => {
    const text = e.currentTarget.value;
    setRawPriceInput(text);
    const parsed = parseSmartRupiahNumber(text);
    if (parsed > 0) {
      setPriceNum(parsed);
    }
  };

  const handlePriceBlur = () => {
    setIsEditingPrice(false);
    const parsed = parseSmartRupiahNumber(rawPriceInput());
    if (parsed > 0) {
      setPriceNum(parsed);
      runCalculation(parsed, dpPercent(), programId(), tenorYears());
    }
  };

  const handleDpInput = (e) => {
    const raw = e.currentTarget.value;
    const nextVal = raw === '' ? '' : Number(raw);
    setDpPercent(nextVal);
    if (raw !== '' && !Number.isNaN(nextVal)) {
      runCalculation(priceNum(), nextVal, programId(), tenorYears());
    }
  };

  const handleDpBlur = () => {
    const raw = dpPercent();
    const clamped =
      raw === '' || Number.isNaN(Number(raw))
        ? 0
        : Math.min(90, Math.max(0, Number(raw)));
    setDpPercent(clamped);
    runCalculation(priceNum(), clamped, programId(), tenorYears());
  };

  const handleProgramChange = (e) => {
    const nextProg = e.currentTarget.value;
    setProgramId(nextProg);
    runCalculation(priceNum(), dpPercent(), nextProg, tenorYears());
  };

  const handleTenorInput = (e) => {
    const raw = e.currentTarget.value;
    const nextVal = raw === '' ? '' : Number(raw);
    setTenorYears(nextVal);
    if (raw !== '' && !Number.isNaN(nextVal) && nextVal > 0) {
      runCalculation(priceNum(), dpPercent(), programId(), nextVal);
    }
  };

  const handleTenorBlur = () => {
    const raw = tenorYears();
    const clamped =
      raw === '' || Number(raw) <= 0
        ? 15
        : Math.min(35, Math.max(1, Number(raw)));
    setTenorYears(clamped);
    runCalculation(priceNum(), dpPercent(), programId(), clamped);
  };

  return (
    <div class="kpr-card-outer">
      <div class="kpr-card-header">
        <div class="kpr-bank-badge">
          <span>KPR</span>
        </div>
        <div class="kpr-header-text">
          <span class="kpr-header-eyebrow">{t('kprTitle')}</span>
          <strong class="kpr-header-title">
            {props.unitName || props.projectName || 'JakUrban Finance'}
          </strong>
        </div>
      </div>

      <div class="kpr-card-body">
        <div class="kpr-form-inner">
          <Show when={unitsList().length > 1 && !props.isUnitLocked}>
            <div class="kpr-field-stack">
              <label class="kpr-label">{t('kprSelectUnitLabel')}</label>
              <select
                class="kpr-select"
                value={selectedUnitId()}
                onChange={handleUnitSelectChange}
              >
                <For each={unitsList()}>
                  {(u) => (
                    <option value={u.id || u.name}>
                      {u.name} ({u.price})
                    </option>
                  )}
                </For>
              </select>
            </div>
          </Show>

          <div class="kpr-row-inline">
            <label class="kpr-label">
              {t('kprPropertyPrice')} <span class="kpr-required-star">*</span>
            </label>
            <div class="kpr-input-addon-box">
              <span class="kpr-prefix">{currencyPrefix()}</span>
              <input
                type="text"
                class="kpr-input-right"
                value={isEditingPrice() ? rawPriceInput() : formatInputRupiahText(priceNum(), true)}
                onFocus={handlePriceFocus}
                onInput={handlePriceInput}
                onBlur={handlePriceBlur}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
            </div>
          </div>

          <div class="kpr-field-stack">
            <label class="kpr-label">{t('kprDownPayment')}</label>
            <div class="kpr-dp-combined-box">
              <input
                type="number"
                min="0"
                max="90"
                class="kpr-dp-pct-input"
                value={dpPercent()}
                onInput={handleDpInput}
                onBlur={handleDpBlur}
              />
              <span class="kpr-dp-divider">%</span>
              <span class="kpr-dp-divider">{currencyPrefix()}</span>
              <input
                type="text"
                class="kpr-dp-nominal-display"
                value={formatInputRupiahText(dpAmount(), true)}
                readOnly
              />
            </div>
          </div>

          <div class="kpr-field-stack">
            <label class="kpr-label">{t('kprProgramLabel')}</label>
            <select
              class="kpr-select"
              value={programId()}
              onChange={handleProgramChange}
            >
              <For each={KPR_PROGRAMS}>
                {(prog) => (
                  <option value={prog.id}>
                    {L(prog.labelId, prog.labelEn, prog.labelMs)}
                  </option>
                )}
              </For>
            </select>
          </div>

          <div class="kpr-row-inline">
            <label class="kpr-label">{t('kprTenorLabel')}</label>
            <div class="kpr-tenor-box">
              <input
                type="number"
                min="1"
                max="35"
                class="kpr-tenor-input"
                value={tenorYears()}
                onInput={handleTenorInput}
                onBlur={handleTenorBlur}
              />
              <span class="kpr-tenor-suffix">{t('kprYears')}</span>
            </div>
          </div>

          <button
            type="button"
            class="kpr-btn-simulate"
            onClick={() => runCalculation(priceNum(), dpPercent(), programId(), tenorYears())}
          >
            {t('kprSimulateBtn')}
          </button>

          <Show when={simulatedResult()}>
            {(res) => (
              <div class="kpr-result-panel">
                <div class="kpr-result-main">
                  <span>{t('kprMonthlyInstallment')}</span>
                  <strong>
                    {formatCompactRupiah(res().monthlyPayment, { useSelectedCurrency: true })}
                    <small>/{L('bln', 'mo', 'bln')}</small>
                  </strong>
                </div>
                <div class="kpr-result-row">
                  <span>DP ({res().dpPercent}%):</span>
                  <strong>{formatCompactRupiah(res().dpNominal, { useSelectedCurrency: true })}</strong>
                </div>
                <div class="kpr-result-row">
                  <span>
                    {L(
                      `Plafon KPR (${100 - res().dpPercent}%):`,
                      `Loan (${100 - res().dpPercent}%):`,
                      `Pinjaman (${100 - res().dpPercent}%):`
                    )}
                  </span>
                  <strong>{formatCompactRupiah(res().loanPrincipal, { useSelectedCurrency: true })}</strong>
                </div>
              </div>
            )}
          </Show>
        </div>

        <div class="kpr-disclaimer">
          <strong>{t('kprDisclaimerBold')}</strong> : {t('kprDisclaimerText')}
        </div>
      </div>
    </div>
  );
}