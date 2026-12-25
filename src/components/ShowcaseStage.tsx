import { useState } from 'react';
import { ArrowLeft, ArrowRight, Download, Play, RotateCcw, Sparkles } from 'lucide-react';
import { createShowcaseZip, showcase, showcaseFiles } from '../data/showcaseFixture.ts';
import { useI18n } from '../i18n.tsx';
import { MarkdownView } from './MarkdownView.tsx';

export function ShowcaseStage({ onExit }: { onExit: () => void }) {
  const { lang, t } = useI18n();
  const [step, setStep] = useState(0);
  const [revealed, setRevealed] = useState(1);
  const [optionIndex, setOptionIndex] = useState(() =>
    showcase.decision.options.findIndex((option) => option.id === showcase.decision.recommendation)
  );
  const [fileIndex, setFileIndex] = useState(1);
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const option = showcase.decision.options[optionIndex];
  const file = showcaseFiles[fileIndex];
  const steps = [
    t('Çoklu AI Tartışması', 'Multi-AI Debate'),
    t('Karar ve Ödünleşimler', 'Decision & Tradeoffs'),
    t('Üretim Planı ve Mimari', 'Production Blueprint & Architecture'),
  ];

  const download = async () => {
    setDownloading(true);
    setDownloadFailed(false);
    try {
      const bytes = await createShowcaseZip(lang);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
      const link = document.createElement('a');
      try {
        link.href = url;
        link.download = 'release-atlas-sample.zip';
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      setDownloadFailed(true);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section className="flex-1 overflow-y-auto" aria-labelledby="showcase-title">
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-8 sm:py-9">
        <header className="glass-panel rounded-3xl bg-gradient-to-br from-[#7c74ff]/20 to-[#3fd0c9]/5 p-5 sm:p-7">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#958fff]/35 bg-[#7c74ff]/10 px-3 py-1 text-xs font-semibold text-[#d1ceff]">
              <Sparkles className="size-3.5" aria-hidden="true" />
              {t('Örnek Oturum · Kayıtlı Demo', 'Sample Session · Prerecorded')}
            </span>
            <button type="button" onClick={onExit} className="glass-pill inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs">
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              {t('Örnekten Çık / Kendi Oturumunu Başlat', 'Exit Sample / Start Your Own')}
            </button>
          </div>
          <h1 id="showcase-title" className="text-3xl font-semibold tracking-tight sm:text-4xl">{showcase.title}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-300">{showcase.brief[lang]}</p>
          <p className="mt-3 text-xs text-zinc-400">
            {t('AI araçları gerekmez. Bu demo sağlayıcı çağırmaz ve oturum kaydetmez.', 'No AI tools required. This sample never calls providers or saves a session.')}
          </p>
        </header>

        <nav aria-label={t('Örnek oturum adımları', 'Sample session steps')} className="grid gap-2 sm:grid-cols-3">
          {steps.map((label, index) => (
            <button key={label} type="button" aria-pressed={step === index} onClick={() => setStep(index)}
              className={`rounded-xl border px-3 py-2 text-left text-sm ${step === index ? 'border-[#958fff]/55 bg-[#7c74ff]/15 text-white' : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'}`}>
              <span className="mr-2 font-mono text-[#b9b4ff]">0{index + 1}</span>{label}
            </button>
          ))}
        </nav>

        {step === 0 && (
          <section aria-label={steps[0]} className="space-y-3">
            <div aria-live="polite" className="space-y-3">
              {showcase.turns.slice(0, revealed).map((turn) => (
                <article key={turn.at} className="glass-card rounded-2xl p-4 sm:p-5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span className="font-semibold text-[#b9b4ff]">{turn.agent}</span>
                    <span className="text-zinc-400">{turn.role[lang]}</span>
                    <time className="ml-auto font-mono text-zinc-400" dateTime={turn.at}>{turn.at}</time>
                  </div>
                  <h2 className="mt-2 text-base font-semibold">{turn.headline[lang]}</h2>
                  <p className="mt-1 text-sm leading-relaxed text-zinc-300">{turn.response[lang]}</p>
                </article>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {revealed < showcase.turns.length ? (
                <button type="button" onClick={() => setRevealed((count) => count + 1)} className="btn-white inline-flex items-center gap-2 px-4 py-2 text-sm">
                  <Play className="size-4" aria-hidden="true" />{t('Sıradaki Yanıtı Aç', 'Reveal Next Turn')}
                </button>
              ) : (
                <button type="button" onClick={() => setStep(1)} className="btn-white inline-flex items-center gap-2 px-4 py-2 text-sm">
                  {t('Kararı İncele', 'Explore the Decision')}<ArrowRight className="size-4" aria-hidden="true" />
                </button>
              )}
              <button type="button" onClick={() => setRevealed(1)} disabled={revealed === 1}
                className="glass-pill inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm disabled:opacity-50">
                <RotateCcw className="size-4" aria-hidden="true" />{t('Baştan Oynat', 'Replay from Start')}
              </button>
            </div>
          </section>
        )}

        {step === 1 && (
          <section aria-label={steps[1]} className="glass-panel space-y-4 rounded-2xl p-4 sm:p-6">
            <h2 className="text-lg font-semibold">{showcase.decision.title[lang]}</h2>
            <div className="flex flex-wrap gap-2">
              {showcase.decision.options.map((item, index) => (
                <button key={item.id} type="button" aria-pressed={item.id === option.id} onClick={() => setOptionIndex(index)}
                  className={`rounded-full border px-3 py-2 text-xs ${item.id === option.id ? 'border-[#958fff]/55 bg-[#7c74ff]/15' : 'border-white/10 hover:bg-white/[0.08]'}`}>
                  {item.title[lang]}
                </button>
              ))}
            </div>
            <div aria-live="polite" className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-[#3fd0c9]/[0.08] p-4 text-sm"><strong className="text-[#88ece7]">{t('Kazanç', 'Benefit')}</strong><p className="mt-1 text-zinc-300">{option.benefit[lang]}</p></div>
              <div className="rounded-xl bg-[#f0b44c]/[0.08] p-4 text-sm"><strong className="text-[#fde3a7]">{t('Bedel', 'Cost')}</strong><p className="mt-1 text-zinc-300">{option.cost[lang]}</p></div>
            </div>
            <p className="border-t border-white/10 pt-4 text-sm leading-relaxed text-zinc-300">
              <strong className="text-white">{t('Kayıtlı Karar:', 'Recorded Decision:')}</strong> {showcase.decision.rationale[lang]}
            </p>
            <button type="button" onClick={() => setStep(2)} className="btn-white inline-flex items-center gap-2 px-4 py-2 text-sm">
              {t('Üretim Planını Aç', 'Open the Blueprint')}<ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </section>
        )}

        {step === 2 && (
          <section aria-label={steps[2]} className="glass-panel min-w-0 space-y-4 rounded-2xl p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{t('Teslim Paketi', 'Release Atlas Handoff')}</h2>
              <button type="button" disabled={downloading} onClick={() => void download()} className="btn-white inline-flex items-center gap-2 px-4 py-2 text-sm disabled:opacity-50">
                <Download className="size-4" aria-hidden="true" />
                {downloading ? t('ZIP hazırlanıyor…', 'Preparing ZIP…') : t('Örnek ZIP’i İndir', 'Download Sample ZIP')}
              </button>
            </div>
            {downloadFailed && <p role="alert" className="text-sm text-[#ffb4ad]">{t('ZIP hazırlanamadı. Lütfen tekrar dene.', 'Could not prepare the ZIP. Please try again.')}</p>}
            <div className="flex flex-wrap gap-2">
              {showcaseFiles.map((item, index) => (
                <button key={item.name} type="button" aria-pressed={item.name === file.name} onClick={() => setFileIndex(index)}
                  className={`rounded-lg border px-2.5 py-1.5 font-mono text-[11px] ${item.name === file.name ? 'border-[#958fff]/55 bg-[#7c74ff]/15' : 'border-white/10 hover:bg-white/[0.08]'}`}>
                  {item.name}
                </button>
              ))}
            </div>
            <div className="min-w-0 overflow-x-auto rounded-xl border border-white/10 bg-black/25 p-3 sm:p-5">
              <MarkdownView content={file.markdown[lang]} />
            </div>
          </section>
        )}
      </div>
    </section>
  );
}
