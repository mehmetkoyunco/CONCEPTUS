import JSZip from 'jszip';
import type { AppLang } from '../i18n.tsx';

type Localized = Record<AppLang, string>;

export const showcase = {
  title: 'Release Atlas',
  brief: {
    en: 'Give a small engineering team a local-first release cockpit: capture release evidence, spot missing checks, and hand off a reviewable packet without putting source code in the cloud.',
    tr: 'Küçük bir mühendislik ekibi için yerel bir sürüm merkezi: Sürüm kanıtlarını topla, eksik kontrolleri saptayıp kaynak kodu buluta yüklemeden incelenebilir bir paket teslim et.',
  },
  turns: [
    {
      at: '14:02:06', agent: 'Claude',
      role: { en: 'Product architect', tr: 'Ürün mimarı' },
      headline: { en: 'Make evidence review the product', tr: 'Kanıt incelemeyi ürünün merkezine al' },
      response: {
        en: 'Start with a release inbox: import local test and build reports, show the three things blocking release, and export a packet a reviewer can open offline. Don’t start with a dashboard full of charts.',
        tr: 'Bir sürüm gelen kutusuyla başla: Yerel test ve derleme raporlarını içe aktar, sürümü engelleyen üç noktayı göster, çevrimdışı incelenebilen bir paket çıkar. Grafiklerle dolu bir panoyla başlama.',
      },
    },
    {
      at: '14:02:31', agent: 'Codex',
      role: { en: 'Reliability engineer', tr: 'Güvenilirlik mühendisi' },
      headline: { en: 'A green check expires', tr: 'Yeşil onay kalıcı değildir' },
      response: {
        en: 'The same test report is meaningless after HEAD changes. Record the capture commit, timestamp, schema version, and source for every observation. An old success is “stale,” not “passing,” and a missing check is “unknown,” not “failed.”',
        tr: 'HEAD değiştiğinde aynı test raporu geçerliliğini yitirir. Her gözleme commit, zaman damgası, şema sürümü ve kaynak ekle. Eski başarı “güncel değil”, eksik kontrol ise “bilinmiyor” demektir.',
      },
    },
    {
      at: '14:03:05', agent: 'Gemini',
      role: { en: 'Delivery architect', tr: 'Teslimat mimarı' },
      headline: { en: 'Split capture from publishing', tr: 'Kaydı yayımlamadan ayır' },
      response: {
        en: 'Use an append-only event log with a disposable read model. Publish a self-contained Markdown packet with human approval, source references, and explicit omissions. If export fails, keep the review and retry the same frozen snapshot; never run build commands automatically.',
        tr: 'Yalnızca ekleme yapılan bir olay günlüğü ve yeniden oluşturulabilen bir görünüm kullan. İnsan onayı, kaynak atıfları ve açıkça belirtilen eksiklerle bağımsız bir Markdown paketi üret. Dışa aktarma başarısızsa incelemeyi koru ve aynı sabit görüntüyü yeniden dene; derleme komutlarını otomatik çalıştırma.',
      },
    },
  ],
  decision: {
    title: { en: 'What is the source of truth?', tr: 'Tek doğruluk kaynağı ne olmalı?' },
    recommendation: 'event-log',
    rationale: {
      en: 'Use an event log for evidence and a rebuildable index for the UI. That preserves provenance without requiring a cloud account. Keep it local and single-writer in v1; shared approvals and synchronization are out of scope.',
      tr: 'Kanıt için olay günlüğü, arayüz için yeniden üretilebilir dizin kullan. Böylece bulut hesabı gerekmeden kanıtın kaynağı korunur. İlk sürüm yerel ve tek yazarlı kalsın; ortak onay ve eşitleme kapsam dışında.',
    },
    options: [
      {
        id: 'event-log',
        title: { en: 'Append-only log + local index', tr: 'Olay günlüğü + yerel dizin' },
        benefit: { en: 'Reviewers can trace every status to its original evidence.', tr: 'İnceleyenler her durumu özgün kanıtına kadar izleyebilir.' },
        cost: { en: 'Requires event schema versions, replay tests, and index rebuilds.', tr: 'Şema sürümleri, yeniden oynatma testleri ve dizin kurma işlemleri gerektirir.' },
      },
      {
        id: 'snapshot',
        title: { en: 'Rewrite a release snapshot', tr: 'Sürüm görüntüsünün üzerine yaz' },
        benefit: { en: 'Fastest prototype with just one file per release.', tr: 'Sürüm başına tek dosyayla en hızlı prototip.' },
        cost: { en: 'Corrections erase provenance and make old approvals hard to explain.', tr: 'Düzeltmeler geçmişi siler; eski onayların gerekçesini açıklamak zorlaşır.' },
      },
      {
        id: 'hosted',
        title: { en: 'Hosted release ledger', tr: 'Bulutta sürüm günlüğü' },
        benefit: { en: 'Shared reviews and approvals across multiple machines.', tr: 'Farklı makinelerde ortak inceleme ve onay.' },
        cost: { en: 'Adds accounts, sync conflicts, and data residency before the core flow is proven.', tr: 'Temel akış doğrulanmadan hesaplar, eşitleme çakışmaları ve veri konumu sorunları getirir.' },
      },
    ],
  },
} as const;

export const showcaseArchitecture = `flowchart LR
  Reports["Local build and test reports"] --> Import["Validate and normalize"]
  Import --> Log["Append-only evidence log"]
  Log --> Index["Rebuildable release index"]
  Index --> Review["Human review and approval"]
  Review --> Export["Frozen Markdown release packet"]`;

export const showcaseFiles: readonly { name: string; markdown: Localized }[] = [
  {
    name: 'README.md',
    markdown: {
      en: `# Release Atlas

A local-first cockpit that turns build and test reports into a reviewable release packet.

## Start here
1. Import a local test report for the current commit.
2. Review missing, stale, and failed checks separately.
3. Approve a fixed snapshot and export the packet.

See **01_ARCHITECTURE.md** for the data flow, **02_DELIVERY_PLAN.md** for the first implementation, and **03_RELEASE_CHECKLIST.md** for the handoff.

> Prerecorded CONCEPTUS sample. This pack describes a proposed product, not a running release system.`,
      tr: `# Release Atlas

Derleme ve test raporlarından incelenebilir sürüm paketleri üreten yerel çalışma alanı.

## Buradan başla
1. Güncel commit için yerel bir test raporu içe aktar.
2. Eksik, güncel olmayan ve başarısız kontrolleri ayrı ayrı incele.
3. Sabit bir görüntüyü onayla ve paketi dışa aktar.

Veri akışı için **01_ARCHITECTURE.md**, ilk uygulama için **02_DELIVERY_PLAN.md**, teslimat için **03_RELEASE_CHECKLIST.md** dosyasına bak.

> CONCEPTUS kayıtlı demo paketi. Çalışan bir sürüm sistemi değil, bir ürün önerisi içerir.`,
    },
  },
  {
    name: '01_ARCHITECTURE.md',
    markdown: {
      en: `# Architecture

The log is authoritative. The index can be discarded and replayed at any time.

\`\`\`mermaid
${showcaseArchitecture}
\`\`\`

## Data contract
Each event records \`eventId\`, \`schemaVersion\`, \`capturedAt\`, \`commit\`, \`source\`, and \`result\`. The importer validates version and size before appending. Reimporting the same event is a no-op.

## Failure boundaries
- HEAD changed: flag older evidence as stale.
- Index is corrupt: rebuild from the log.
- Export fails: keep the frozen snapshot and retry without changing approval.
- Input file is invalid: report the filename and reason without appending an event.`,
      tr: `# Mimari

Olay günlüğü doğruluk kaynağıdır. Dizin silinip günlükten yeniden oluşturulabilir.

\`\`\`mermaid
${showcaseArchitecture}
\`\`\`

## Veri sözleşmesi
Her olay \`eventId\`, \`schemaVersion\`, \`capturedAt\`, \`commit\`, \`source\` ve \`result\` alanlarını taşır. İçe aktarıcı önce sürümü ve boyutu doğrular. Aynı olay yeniden eklenmez.

## Hata sınırları
- HEAD değişti: eski kanıtı güncel değil olarak işaretle.
- Dizin bozuldu: günlükten yeniden oluştur.
- Dışa aktarma başarısız: görüntüyü sakla, onayı değiştirmeden yeniden dene.
- Girdi geçersiz: dosya adını ve nedeni göster, olay ekleme.`,
    },
  },
  {
    name: '02_DELIVERY_PLAN.md',
    markdown: {
      en: `# Delivery plan

| Phase | Implementation | Acceptance check |
| --- | --- | --- |
| 1 · Capture | Import one JUnit XML and one build JSON report | Invalid input cannot change the log; duplicate import leaves one event |
| 2 · Review | Derive unknown, stale, failed, and passing from commit-bound evidence | Switching HEAD changes a passing check to stale |
| 3 · Ship | Freeze the selected evidence, record approval, export the Markdown packet | Two exports of one approval contain the same evidence and checklist |

## Explicitly out of scope
Cloud sync, background CI, automatic provider calls, and automatic release publishing.`,
      tr: `# Teslimat planı

| Aşama | Uygulama | Kabul kontrolü |
| --- | --- | --- |
| 1 · Kayıt | Bir JUnit XML ve bir derleme JSON raporunu içe aktar | Geçersiz girdi günlüğü değiştirmez; yinelenen rapor tek olay üretir |
| 2 · İnceleme | Commit'e bağlı kanıttan bilinmiyor, eski, başarısız ve başarılı durumlarını türet | HEAD değiştiğinde başarılı kontrol eskiye düşer |
| 3 · Teslimat | Kanıtı sabitle, onayı kaydet ve Markdown paketi çıkar | Aynı onayın iki çıktısı aynı kanıtı ve kontrol listesini içerir |

## Kapsam dışı
Bulut eşitleme, arka planda CI, otomatik sağlayıcı çağrıları ve otomatik sürüm yayımlama.`,
    },
  },
  {
    name: '03_RELEASE_CHECKLIST.md',
    markdown: {
      en: `# Release checklist

- [ ] Confirm packet commit matches the reviewed checkout.
- [ ] Confirm required checks are current and have traceable sources.
- [ ] Record the owner and reason for any accepted exception.
- [ ] Record human approval against the frozen snapshot.
- [ ] Open the exported packet offline and verify that its Markdown is complete.

## Recovery drill
Delete only the derived index, rebuild from the event log, and compare the reviewed release status with the frozen snapshot.`,
      tr: `# Sürüm kontrol listesi

- [ ] Paketteki commit ile incelenen çalışma kopyası eşleşiyor.
- [ ] Zorunlu kontroller güncel ve kaynakları izlenebilir.
- [ ] Kabul edilen her istisnanın sorumlusu ve gerekçesi kayıtlı.
- [ ] İnsan onayı sabit görüntüye kaydedildi.
- [ ] Dışa aktarılan paket çevrimdışı açıldı ve Markdown dosyaları tam.

## Kurtarma provası
Yalnızca türetilen dizini sil, olay günlüğünden yeniden kur ve incelenen durumu sabit görüntüyle karşılaştır.`,
    },
  },
];

export async function createShowcaseZip(lang: AppLang): Promise<ArrayBuffer> {
  const zip = new JSZip();
  for (const file of showcaseFiles) zip.file(file.name, file.markdown[lang]);
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}
