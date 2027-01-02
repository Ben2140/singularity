'use strict';

const SHARE_SITE = 'https://perprop.trade/';
const SHARE_WIDTH = 1200, SHARE_HEIGHT = 630;
const SHARE_IMAGE_EVENTS = 10, SHARE_VIDEO_EVENTS = 20, SHARE_VIDEO_STEP_MS = 600, SHARE_VIDEO_HOLD_MS = 2500, SHARE_VIDEO_HEIGHT = 675;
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
  const feed = liqState.rows.filter(row => liqIsTop(row.coin));
  const confirmed = feed.filter(row => !row.imminent);
  // Volatility is judged at each event's own time, so a burst is still flagged after the live label has cooled.
  const highAt = (rows, row) => liqVolatility(rows.filter(other => other.time <= row.time), row.time);
  const copy = row => {
    const own = highAt(confirmed.filter(other => other.coin === row.coin), row);
    return { coin: row.coin, ...liqRowParts(row), hot: own.level === 'HIGH', hotSide: own.side,
      marketHot: highAt(confirmed, row).level === 'HIGH' };
  };
  const volatility = liqVolatility(liqLog.filter(row => liqIsTop(row.coin)), now);
  return { kind, session: session.name, time: now, rows: feed.slice(0, SHARE_IMAGE_EVENTS).map(copy),
    events: confirmed.slice(0, SHARE_VIDEO_EVENTS).map(copy),
    status: document.querySelector('#flow-state').textContent,
    volatility: liqVolatilityText(volatility), volatilitySide: volatility.side };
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
function shareWrap(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    let remaining = word;
    if (line && ctx.measureText(`${line} ${remaining}`).width <= maxWidth) {
      line += ` ${remaining}`;
      continue;
    }
    if (line) { lines.push(line); line = ''; }
    while (remaining && ctx.measureText(remaining).width > maxWidth) {
      let end = remaining.length;
      while (end > 1 && ctx.measureText(remaining.slice(0, end)).width > maxWidth) end--;
      lines.push(remaining.slice(0, end));
      remaining = remaining.slice(end);
    }
    line = remaining;
  }
  if (line) lines.push(line);
  return lines;
}
// The liquidation graphics mirror the on-screen panel: same colours, fonts and row layout, drawn at 2x.
const SHARE_UI = '"Space Grotesk", sans-serif', SHARE_MONO = '"DM Mono", monospace';
const PANEL_WIDTH = 540, PANEL_SCALE = 2, PANEL_PAD = 25, PANEL_HEADER = 138, PANEL_FOOTER = 48;

function sharePanelRow(ctx, row) {
  const color = row.side === 'LONG' ? '#ff8a7a' : '#c7f276';
  const width = PANEL_WIDTH - 2 * PANEL_PAD - 12;
  const lines = [[]];
  let used = 0;
  const segments = [[row.prefix, '#dce7dc', ''], [row.price, color, ''], [row.joiner, '#dce7dc', ''], [row.exchange, '#c7f276', '600 ']];
  for (const [text, fill, weight] of segments) {
    const font = `${weight}13px ${SHARE_UI}`;
    ctx.font = font;
    for (const word of text.split(/(?<= )/)) {
      const size = ctx.measureText(word).width;
      if (used && used + size > width) { lines.push([]); used = 0; }
      lines.at(-1).push({ text: word, color: fill, font, x: used });
      used += size;
    }
  }
  ctx.font = `11px ${SHARE_MONO}`;
  const level = row.level ? shareWrap(ctx, row.pin ? `${row.pin} ${row.level}` : row.level, width) : [];
  return { row, color, lines, level, height: 14 + lines.length * 20 + (level.length ? 6 + level.length * 16 : 0) + 20 + 14 };
}
function drawSharePanelRow(ctx, item, y) {
  const { row, color, lines, level, height } = item;
  if (row.imminent) {
    ctx.fillStyle = '#ffd23f0d';
    ctx.fillRect(PANEL_PAD, y, PANEL_WIDTH - 2 * PANEL_PAD, height - 1);
  }
  ctx.fillStyle = color;
  if (row.imminent) for (let dash = 0; dash < height - 1; dash += 7) ctx.fillRect(PANEL_PAD, y + dash, 2, Math.min(4, height - 1 - dash));
  else ctx.fillRect(PANEL_PAD, y, 2, height - 1);
  const x = PANEL_PAD + 12;
  let baseline = y + 14 + 14;
  for (const line of lines) {
    for (const word of line) {
      ctx.font = word.font;
      ctx.fillStyle = word.color;
      ctx.fillText(word.text, x + word.x, baseline);
    }
    baseline += 20;
  }
  if (level.length) baseline += 4;
  ctx.font = `11px ${SHARE_MONO}`;
  level.forEach((text, index) => {
    ctx.fillStyle = '#f4c96b';
    ctx.fillText(text, x, baseline);
    if (!index && row.direction) {
      ctx.fillStyle = row.direction === 'High' ? '#c7f276' : '#ff8a7a';
      ctx.fillText(row.pin, x, baseline);
    }
    baseline += 16;
  });
  ctx.font = `9px ${SHARE_MONO}`;
  ctx.fillStyle = '#9caf9f';
  ctx.textAlign = 'right';
  ctx.fillText(row.time, PANEL_WIDTH - PANEL_PAD, y + height - 14);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#293b2f';
  ctx.fillRect(PANEL_PAD, y + height - 1, PANEL_WIDTH - 2 * PANEL_PAD, 1);
}
function drawSharePanelFrame(ctx, snapshot, height) {
  ctx.fillStyle = '#101d17';
  ctx.fillRect(0, 0, PANEL_WIDTH, PANEL_HEADER);
  ctx.fillRect(0, height - PANEL_FOOTER, PANEL_WIDTH, PANEL_FOOTER);
  ctx.font = `9px ${SHARE_MONO}`;
  ctx.fillStyle = '#c7f276';
  ctx.fillText('02', PANEL_PAD, 28);
  ctx.fillStyle = '#91a494';
  ctx.fillText('THE SQUEEZE', PANEL_PAD + 20, 28);
  ctx.fillStyle = '#eef6ec';
  ctx.font = `700 28px ${SHARE_UI}`;
  ctx.fillText('Liquidations', PANEL_PAD, 62);
  ctx.textAlign = 'right';
  ctx.font = `9px ${SHARE_MONO}`;
  ctx.fillStyle = '#e6c594';
  ctx.fillText(snapshot.status || '', PANEL_WIDTH - PANEL_PAD, 36);
  ctx.fillStyle = snapshot.volatilitySide === 'LONG' ? '#ff8a7a' : snapshot.volatilitySide === 'SHORT' ? '#c7f276' : '#a2b3a5';
  ctx.fillText(shareFit(ctx, snapshot.volatility, 320), PANEL_WIDTH - PANEL_PAD, 108);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#c7f276';
  ctx.fillText(`${snapshot.session.toUpperCase()} SESSION`, PANEL_PAD, 108);
  ctx.fillStyle = '#283c30';
  ctx.fillRect(PANEL_PAD, 88, PANEL_WIDTH - 2 * PANEL_PAD, 1);
  ctx.fillRect(PANEL_PAD, 124, PANEL_WIDTH - 2 * PANEL_PAD, 1);
  ctx.font = `9px ${SHARE_MONO}`;
  ctx.fillStyle = '#9bad9e';
  ctx.fillText(shareTime(snapshot.time), PANEL_PAD, height - 20);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#c7f276';
  ctx.font = `700 13px ${SHARE_UI}`;
  ctx.fillText('PerProp.trade', PANEL_WIDTH - PANEL_PAD, height - 20);
  ctx.textAlign = 'left';
}
// Without a fixed height the canvas grows to hold every row; with one, rows that do not fit are left out.
function drawLiquidationPanel(canvas, snapshot, rows, { fixedHeight = 0, offset = 0 } = {}) {
  if (canvas.width !== PANEL_WIDTH * PANEL_SCALE) canvas.width = PANEL_WIDTH * PANEL_SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable');
  const layout = rows.map(row => sharePanelRow(ctx, row));
  const height = fixedHeight || Math.max(420, PANEL_HEADER + layout.reduce((sum, item) => sum + item.height, 0) + PANEL_FOOTER + 8);
  if (canvas.height !== height * PANEL_SCALE) canvas.height = height * PANEL_SCALE;
  ctx.setTransform(PANEL_SCALE, 0, 0, PANEL_SCALE, 0, 0);
  ctx.fillStyle = '#101d17';
  ctx.fillRect(0, 0, PANEL_WIDTH, height);
  let y = PANEL_HEADER - offset * (layout[0]?.height || 0);
  for (const item of layout) {
    if (y >= height - PANEL_FOOTER) break;
    drawSharePanelRow(ctx, item, y);
    y += item.height;
  }
  if (!layout.length) {
    ctx.font = `11px ${SHARE_MONO}`;
    ctx.fillStyle = '#a8b9aa';
    ctx.fillText('No matching liquidations available', PANEL_PAD, PANEL_HEADER + 30);
  }
  drawSharePanelFrame(ctx, { ...snapshot, ...sharePanelVolatility(snapshot, rows) }, height);
}
// Names every ticker that was in a high-volatility burst among the rows shown so far.
function sharePanelVolatility(snapshot, rows) {
  const hot = rows.filter(row => row.hot);
  const coins = [...new Set(hot.map(row => row.coin))];
  if (coins.length) {
    const names = coins.slice(0, 5).map(coin => `$${coin}`).join(' ') + (coins.length > 5 ? ` +${coins.length - 5}` : '');
    return { volatility: `HIGH VOLATILITY ON ${names}`,
      volatilitySide: coins.length === 1 ? hot[0].hotSide : null };
  }
  return rows.some(row => row.marketHot) ? { volatility: 'HIGH VOLATILITY', volatilitySide: null } : {};
}
function drawShareGraphic(canvas, snapshot) {
  if (snapshot.kind === 'liquidations') {
    drawLiquidationPanel(canvas, snapshot, snapshot.rows);
    return;
  }
  if (canvas.width !== SHARE_WIDTH) canvas.width = SHARE_WIDTH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable');
  const height = SHARE_HEIGHT;
  if (canvas.height !== height) canvas.height = height;
  ctx.fillStyle = '#091710';
  ctx.fillRect(0, 0, SHARE_WIDTH, height);
  ctx.fillStyle = '#a7b8aa';
  ctx.font = '20px sans-serif';
  ctx.fillText(`SNAPSHOT · ${snapshot.session.toUpperCase()} SESSION · ${shareTime(snapshot.time)}`, 56, 91);
  ctx.fillStyle = '#f0f7ec';
  ctx.font = 'bold 44px sans-serif';
  ctx.fillText('Top Tickers from cryptoS to Stocks', 56, 150);
  ctx.font = '19px sans-serif';
  ctx.fillStyle = '#a7b8aa';
  ctx.fillText('15-minute trade ranking', 56, 184);
  if (!snapshot.rows.length) ctx.fillText('No ticker data available', 56, 265);
  snapshot.rows.forEach((row, i) => {
    const x = 56 + Math.floor(i / 5) * 555, y = 239 + (i % 5) * 66;
    ctx.fillStyle = '#eaf3e8';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(shareFit(ctx, `${i + 1}. $${row.coin}`, 200), x, y);
    ctx.font = '23px sans-serif';
    ctx.fillText(shareFit(ctx, row.price, 180), x + 205, y);
    ctx.fillStyle = row.change.startsWith('-') ? '#ff858a' : '#c7f276';
    ctx.fillText(shareFit(ctx, row.change, 100), x + 400, y);
  });
  ctx.fillStyle = '#c7f276';
  ctx.textAlign = 'right';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('PerProp.trade', 1144, height - 45);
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
    const count = kind === 'liquidations' ? snapshot.events.length : 0;
    shareVideo.disabled = !count;
    shareVideo.textContent = 'Create video';
    shareStatus.textContent = prepared ? 'Prepared video ready to share.' : kind === 'liquidations' && !count ? 'No confirmed liquidations yet for a video.'
      : kind === 'liquidations' ? `Image ready. A video would show ${count} liquidation${count === 1 ? '' : 's'}${count < 15 ? '; more are added as they arrive' : ''}.`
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
    const rows = snapshot.events, total = rows.length;
    // Oldest first, each new event sliding in on top like the live feed.
    const draw = elapsed => {
      const step = Math.min(total, Math.floor(elapsed / SHARE_VIDEO_STEP_MS) + 1);
      const entering = Math.max(0, 1 - (elapsed - (step - 1) * SHARE_VIDEO_STEP_MS) / 250);
      drawLiquidationPanel(canvas, snapshot, rows.slice(total - step), { fixedHeight: SHARE_VIDEO_HEIGHT, offset: entering });
    };
    draw(0);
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
      const start = Date.now(), duration = total * SHARE_VIDEO_STEP_MS + SHARE_VIDEO_HOLD_MS;
      timer = setInterval(() => {
        const elapsed = Date.now() - start;
        draw(Math.min(elapsed, duration));
        if (elapsed >= duration) { clearInterval(timer); recorder.stop(); }
      }, 50);
    } catch (error) { cleanup(); reject(error); }
  });
}
async function createShareVideo(snapshot, generation) {
  shareVideo.disabled = true;
  const seconds = Math.round((snapshot.events.length * SHARE_VIDEO_STEP_MS + SHARE_VIDEO_HOLD_MS) / 1000);
  shareStatus.textContent = `Creating a ${seconds}-second video of ${snapshot.events.length} liquidations… keep this tab open.`;
  try {
    const blob = await recordShareVideo(snapshot);
    if (generation !== shareGeneration) return;
    const videoSnapshot = { ...snapshot, rows: snapshot.events };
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
