'use strict';

const SHARE_SITE = 'https://perprop.trade/';
const SHARE_WIDTH = 1200, SHARE_HEIGHT = 630;
const shareDialog = document.querySelector('#share-dialog');
const shareStatus = document.querySelector('#share-status');
const sharePreview = document.querySelector('#share-preview');
const shareFile = document.querySelector('#share-file');
const shareX = document.querySelector('#share-x');
const shareTelegram = document.querySelector('#share-telegram');
const shareDownload = document.querySelector('#share-download');
const shareVideo = document.querySelector('#share-video');
const shareVideoDownload = document.querySelector('#share-download-video');
const shareVideoReady = document.querySelector('#share-video-ready');
let shareMedia = null, shareImage = null, shareVideoMedia = null, sharePreviewUrl = null, shareGeneration = 0;
let shareCaption = '', preparedVideo = null;

function shareTime(time) {
  return new Date(time).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}
function shareSnapshot(kind, now = Date.now()) {
  const session = whaleSession(now);
  if (kind === 'markets') {
    const rows = currentMarketTopAssets.map(coin => latestItems.get(coin)).filter(Boolean)
      .map(item => ({ coin: item.coin, price: price(item.record.price), change: percent(item.record.change).text }));
    return { kind, session: session.name, time: now, rows };
  }
  const rows = liqState.rows.filter(row => !row.imminent && liqIsTop(row.coin))
    .slice(0, 6).map(row => ({ coin: row.coin, side: row.side, notional: liqAmount(row.notional),
      price: liqPrice(row.price), exchange: row.exchange, time: row.time }));
  const recent = rows.filter(row => row.time >= session.start && row.time <= now && now - row.time <= LIQ_VOL_WINDOW_MS);
  const volatility = liqVolatility(liqLog.filter(row => liqIsTop(row.coin)), now);
  return { kind, session: session.name, time: now, rows, recent, volatility: liqVolatilityText(volatility),
    volatilitySide: volatility.side, high: volatility.level === 'HIGH' };
}
function shareText(snapshot) {
  const tickers = [...new Set(snapshot.rows.map(row => `$${row.coin}`))].join(' ');
  const heading = snapshot.kind === 'markets' ? `Top Tickers with ${snapshot.session} Session` : 'Liquidations from Top Tickers';
  return tickers ? `${heading}: ${tickers}` : heading;
}
function shareFit(ctx, text, maxWidth) {
  let value = String(text);
  while (value.length > 1 && ctx.measureText(value).width > maxWidth) value = value.slice(0, -1);
  return value === String(text) ? value : `${value.slice(0, -1)}…`;
}
function drawShareGraphic(canvas, snapshot, count = snapshot.rows.length) {
  if (canvas.width !== SHARE_WIDTH) canvas.width = SHARE_WIDTH;
  if (canvas.height !== SHARE_HEIGHT) canvas.height = SHARE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable');
  ctx.fillStyle = '#091710';
  ctx.fillRect(0, 0, SHARE_WIDTH, SHARE_HEIGHT);
  if (snapshot.kind !== 'markets') {
    ctx.fillStyle = '#c7f276';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('PERPROP.TRADE', 56, 55);
  }
  ctx.fillStyle = '#a7b8aa';
  ctx.font = '20px sans-serif';
  ctx.fillText(`SNAPSHOT · ${snapshot.session.toUpperCase()} SESSION · ${shareTime(snapshot.time)}`, 56, 91);
  ctx.fillStyle = '#f0f7ec';
  ctx.font = 'bold 44px sans-serif';
  ctx.fillText(snapshot.kind === 'markets' ? 'Top Tickers from cryptoS to Stocks' : 'LIQUIDATION SNAPSHOT', 56, 150);
  ctx.font = '19px sans-serif';
  ctx.fillStyle = '#a7b8aa';
  if (snapshot.kind === 'markets') {
    ctx.fillText('15-minute trade ranking', 56, 184);
  } else {
    ctx.fillStyle = snapshot.volatilitySide === 'LONG' ? '#ff8a7a' : snapshot.volatilitySide === 'SHORT' ? '#c7f276' : '#a7b8aa';
    const label = shareFit(ctx, snapshot.volatility, 600);
    ctx.fillText(label, 56, 184);
    ctx.fillStyle = '#a7b8aa';
    ctx.fillText(' · All exchanges · sampled events', 56 + ctx.measureText(label).width, 184);
  }
  const rows = snapshot.rows.slice(0, count);
  if (!rows.length) {
    ctx.fillText(snapshot.kind === 'markets' ? 'No ticker data available' : 'No confirmed matching liquidations available', 56, 265);
  }
  rows.forEach((row, i) => {
    if (snapshot.kind === 'markets') {
      const x = 56 + Math.floor(i / 5) * 555, y = 239 + (i % 5) * 66;
      ctx.fillStyle = '#eaf3e8';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText(shareFit(ctx, `${i + 1}. $${row.coin}`, 200), x, y);
      ctx.font = '23px sans-serif';
      ctx.fillText(shareFit(ctx, row.price, 180), x + 205, y);
      ctx.fillStyle = row.change.startsWith('-') ? '#ff858a' : '#c7f276';
      ctx.fillText(shareFit(ctx, row.change, 100), x + 400, y);
    } else {
      const y = 236 + i * 58;
      const color = row.side === 'LONG' ? '#ff8a7a' : '#c7f276';
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(64, y - 8, 7, 0, 2 * Math.PI);
      ctx.fill();
      ctx.font = 'bold 23px sans-serif';
      const prefix = shareFit(ctx, `#${row.coin} Liquidated ${row.side === 'LONG' ? 'Long' : 'Short'}: ${row.notional} at `, 780 - ctx.measureText(row.price).width);
      ctx.fillStyle = '#dce7dc';
      ctx.fillText(prefix, 82, y);
      ctx.fillStyle = color;
      ctx.fillText(row.price, 82 + ctx.measureText(prefix).width, y);
      ctx.font = '18px sans-serif';
      ctx.fillStyle = '#c7f276';
      const exchange = shareFit(ctx, row.exchange, 150);
      ctx.fillText(exchange, 82, y + 23);
      ctx.fillStyle = '#a7b8aa';
      ctx.fillText(` · ${shareTime(row.time)}`, 82 + ctx.measureText(exchange).width, y + 23);
    }
  });
  ctx.fillStyle = '#a7b8aa';
  ctx.font = '17px sans-serif';
  if (snapshot.kind !== 'markets') ctx.fillText('Confirmed events only · timestamps shown · not a complete market feed', 56, 585);
  ctx.fillStyle = '#c7f276';
  ctx.textAlign = 'right';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('PerProp.trade', 1144, 585);
  ctx.textAlign = 'left';
}
function shareBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not generate image')), 'image/png'));
}
function shareSetMedia(blob, filename, kind) {
  shareMedia = { blob, filename, kind };
  if (kind === 'image') shareImage = shareMedia;
  else { shareVideoMedia = shareMedia; shareVideoDownload.hidden = false; }
  shareFile.disabled = false;
  shareX.disabled = false;
  shareTelegram.disabled = false;
  shareDownload.disabled = false;
}
async function openShare(kind, prepared = null) {
  const generation = ++shareGeneration, snapshot = prepared ? prepared.snapshot : shareSnapshot(kind);
  shareMedia = null;
  shareImage = null;
  shareVideoMedia = null;
  shareFile.disabled = true;
  shareX.disabled = true;
  shareTelegram.disabled = true;
  shareDownload.disabled = true;
  shareVideo.hidden = true;
  shareVideoDownload.hidden = true;
  shareStatus.textContent = 'Preparing image…';
  document.querySelector('#share-title').textContent = kind === 'markets' ? 'Share markets' : 'Share liquidations';
  shareCaption = shareText(snapshot);
  document.querySelector('#share-x-text').href = `https://x.com/intent/post?${new URLSearchParams({ text: shareCaption, url: SHARE_SITE })}`;
  document.querySelector('#share-telegram-text').href = `https://t.me/share/url?${new URLSearchParams({ text: shareCaption, url: SHARE_SITE })}`;
  shareDialog.showModal();
  try {
    const canvas = document.createElement('canvas');
    drawShareGraphic(canvas, snapshot);
    const blob = await shareBlob(canvas);
    if (generation !== shareGeneration) return;
    if (sharePreviewUrl) URL.revokeObjectURL(sharePreviewUrl);
    sharePreviewUrl = URL.createObjectURL(blob);
    sharePreview.src = sharePreviewUrl;
    shareSetMedia(blob, `perprop-${kind}.png`, 'image');
    if (prepared) shareSetMedia(prepared.blob, prepared.filename, 'video');
    shareVideo.hidden = kind !== 'liquidations';
    shareVideo.disabled = !snapshot.high || !snapshot.recent.length;
    shareVideo.textContent = 'Create video';
    shareStatus.textContent = prepared ? 'Prepared video ready to share.' : kind === 'liquidations' && !snapshot.high ? 'Video is available during high volatility.'
      : kind === 'liquidations' && !snapshot.recent.length ? 'No recent confirmed events in this session for a video.'
        : 'Image ready. Data is a snapshot, not a live feed.';
    shareVideo.onclick = () => createShareVideo(snapshot, generation);
  } catch (error) {
    console.warn('Share image unavailable', error);
    if (generation === shareGeneration) shareStatus.textContent = 'Could not create the share image in this browser.';
  }
}
function recordShareVideo(snapshot) {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    const videoSnapshot = { ...snapshot, rows: snapshot.recent };
    drawShareGraphic(canvas, videoSnapshot, 0);
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      reject(new Error('Video recording is not supported in this browser'));
      return;
    }
    let stream, recorder, timer;
    const chunks = [];
    const cleanup = () => { clearInterval(timer); stream?.getTracks().forEach(track => track.stop()); };
    try {
      stream = canvas.captureStream(24);
      const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/mp4'].find(type => MediaRecorder.isTypeSupported?.(type));
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = event => { cleanup(); reject(event.error || new Error('Video recording failed')); };
      recorder.onstop = () => {
        cleanup();
        if (!chunks.length) { reject(new Error('Video recording was empty')); return; }
        resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }));
      };
      recorder.start();
      const start = Date.now(), duration = 5000;
      timer = setInterval(() => {
        const progress = Math.min(1, (Date.now() - start) / duration);
        drawShareGraphic(canvas, videoSnapshot, Math.min(videoSnapshot.rows.length, Math.ceil(progress * videoSnapshot.rows.length)));
        if (progress >= 1) { clearInterval(timer); recorder.stop(); }
      }, 100);
    } catch (error) { cleanup(); reject(error); }
  });
}
async function createShareVideo(snapshot, generation) {
  shareVideo.disabled = true;
  shareStatus.textContent = 'Creating a five-second video…';
  try {
    const blob = await recordShareVideo(snapshot);
    if (generation !== shareGeneration) return;
    const videoSnapshot = { ...snapshot, rows: snapshot.recent };
    const filename = `perprop-liquidations.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
    preparedVideo = { blob, filename, snapshot: videoSnapshot };
    shareVideoReady.hidden = false;
    shareCaption = shareText(videoSnapshot);
    document.querySelector('#share-x-text').href = `https://x.com/intent/post?${new URLSearchParams({ text: shareCaption, url: SHARE_SITE })}`;
    document.querySelector('#share-telegram-text').href = `https://t.me/share/url?${new URLSearchParams({ text: shareCaption, url: SHARE_SITE })}`;
    shareSetMedia(blob, filename, 'video');
    shareStatus.textContent = 'Video ready. Share file now shares the video; the image and video can both be downloaded.';
  } catch (error) {
    console.warn('Share video unavailable', error);
    if (generation === shareGeneration) shareStatus.textContent = 'Video unavailable in this browser; the image is still available.';
  } finally {
    if (generation === shareGeneration) shareVideo.disabled = false;
  }
}
document.querySelector('#share-markets').addEventListener('click', () => openShare('markets'));
document.querySelector('#share-liquidations').addEventListener('click', () => openShare('liquidations'));
shareVideoReady.addEventListener('click', () => { if (preparedVideo) openShare('liquidations', preparedVideo); });
document.querySelector('#share-close').addEventListener('click', () => shareDialog.close());
shareDialog.addEventListener('close', () => {
  if (shareDialog.open) return;
  shareGeneration++;
  shareMedia = null;
  shareImage = null;
  shareVideoMedia = null;
  if (sharePreviewUrl) URL.revokeObjectURL(sharePreviewUrl);
  sharePreviewUrl = null;
  sharePreview.removeAttribute('src');
});
function downloadShareMedia(media) {
  if (!media) return;
  const url = URL.createObjectURL(media.blob), link = document.createElement('a');
  link.href = url;
  link.download = media.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
shareDownload.addEventListener('click', () => downloadShareMedia(shareImage));
shareVideoDownload.addEventListener('click', () => downloadShareMedia(shareVideoMedia));
async function shareSelectedFile() {
  if (!shareMedia) return;
  if (typeof File === 'undefined' || !navigator.share || !navigator.canShare) {
    shareStatus.textContent = 'File sharing is not supported here. Download the file and attach it manually.';
    return;
  }
  try {
    const file = new File([shareMedia.blob], shareMedia.filename, { type: shareMedia.blob.type });
    if (!navigator.canShare({ files: [file] })) {
      shareStatus.textContent = 'File sharing is not supported here. Download the file and attach it manually.';
      return;
    }
    await navigator.share({ title: 'PerProp.trade', text: `${shareCaption}\n${SHARE_SITE}`, files: [file] });
  } catch (error) {
    if (error.name !== 'AbortError') {
      console.warn('File sharing unavailable', error);
      shareStatus.textContent = 'Could not share the file. Download it and attach it manually.';
    }
  }
}
shareFile.addEventListener('click', shareSelectedFile);
shareX.addEventListener('click', shareSelectedFile);
shareTelegram.addEventListener('click', shareSelectedFile);
