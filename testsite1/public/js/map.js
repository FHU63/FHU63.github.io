'use strict';

const mapImageCache = new Map();

function loadMapImage(url) {
  if (!mapImageCache.has(url)) {
    const img = new Image();
    img.src = url;
    mapImageCache.set(url, img);
  }
  return mapImageCache.get(url);
}

function cellFromEvent(event, canvas, map) {
  const rect = canvas.getBoundingClientRect();
  const fx = (event.clientX - rect.left) / rect.width;
  const fy = (event.clientY - rect.top) / rect.height;
  return {
    x: Math.min(map.cols - 1, Math.max(0, Math.floor(fx * map.cols))),
    y: Math.min(map.rows - 1, Math.max(0, Math.floor(fy * map.rows))),
  };
}

function drawCellMarker(ctx, cell, cellW, cellH, color, fill, label) {
  const pad = 2;
  const x = cell.x * cellW + pad;
  const y = cell.y * cellH + pad;
  const w = cellW - pad * 2;
  const h = cellH - pad * 2;
  if (fill && fill !== 'rgba(0,0,0,0)') {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y, w, h);
  if (label) {
    ctx.font = 'bold 12px sans-serif';
    ctx.textBaseline = 'top';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(x, y, tw + 8, 16);
    ctx.fillStyle = color;
    ctx.fillText(label, x + 4, y + 2);
  }
}

function drawMap(canvas, map, markers = [], options = {}) {
  const img = loadMapImage(map.url);
  const ratio =
    img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : 9 / 16;

  function paint() {
    const width = canvas.clientWidth || 800;
    const height = Math.round(width * ratio);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (img.complete && img.naturalWidth) ctx.drawImage(img, 0, 0, width, height);

    const cellW = width / map.cols;
    const cellH = height / map.rows;

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.lineWidth = 1;
    for (let c = 1; c < map.cols; c++) {
      ctx.beginPath();
      ctx.moveTo(c * cellW, 0);
      ctx.lineTo(c * cellW, height);
      ctx.stroke();
    }
    for (let r = 1; r < map.rows; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * cellH);
      ctx.lineTo(width, r * cellH);
      ctx.stroke();
    }

    if (options.highlight) {
      drawCellMarker(ctx, options.highlight, cellW, cellH, '#f2e6cf', 'rgba(242, 230, 207, 0.25)', '');
    }
    for (const m of markers) {
      drawCellMarker(ctx, m.cell, cellW, cellH, m.color, m.fill || 'rgba(0,0,0,0)', m.label || '');
    }
  }

  if (img.complete && img.naturalWidth) paint();
  else img.onload = paint;
}
