import * as THREE from 'three';
import { toon, canvasTexture } from './materials.js?v=4';
import { mergeStatic } from './merge.js?v=1';

// 正式尺寸（公尺）。球網沿 x 軸放在 z = 0，玩家在 z > 0 那側
export const COURT = {
  halfLength: 6.70,
  halfWidthDoubles: 3.05,
  halfWidthSingles: 2.59,
  shortService: 1.98,
  longServiceDoubles: 5.94,
  netCenterHeight: 1.524,
  postHeight: 1.55,
};

const MAT_W = 8.2;   // 球場地墊（含外圍緩衝區）
const MAT_L = 16.4;

function courtTexture(mobile = false) {
  return canvasTexture(mobile ? 512 : 1024, mobile ? 1024 : 2048, (ctx) => {
    if (mobile) ctx.scale(0.5, 0.5);
    const w = 1024, h = 2048;
    const sx = w / MAT_W, sz = h / MAT_L;
    const px = (x) => (x + MAT_W / 2) * sx;
    const pz = (z) => (z + MAT_L / 2) * sz;
    const { halfLength: L, halfWidthDoubles: D, halfWidthSingles: S, shortService: SS, longServiceDoubles: LS } = COURT;

    // 外圍緩衝區底色（微漸層，外緣稍深讓場內更突出）
    const outerGrad = ctx.createRadialGradient(w / 2, h / 2, w * 0.15, w / 2, h / 2, h * 0.58);
    outerGrad.addColorStop(0, '#1e7660');
    outerGrad.addColorStop(1, '#145848');
    ctx.fillStyle = outerGrad;
    ctx.fillRect(0, 0, w, h);

    // 場內區域（明亮翡翠綠 + 中央柔光聚光感）
    const innerGrad = ctx.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, h * 0.44);
    innerGrad.addColorStop(0, '#2fae84');
    innerGrad.addColorStop(0.65, '#289c76');
    innerGrad.addColorStop(1, '#228b69');
    ctx.fillStyle = innerGrad;
    ctx.fillRect(px(-D), pz(-L), D * 2 * sx, L * 2 * sz);

    // 單打區極微提亮，讓單打邊線在比賽視角更容易辨識
    ctx.fillStyle = 'rgba(255, 255, 255, 0.032)';
    ctx.fillRect(px(-S), pz(-L), S * 2 * sx, L * 2 * sz);

    // 比賽用 PVC 地墊拼接縫（四條縱向捲材接縫）
    for (const seamX of [-2.05, 0, 2.05]) {
      const x = Math.round(px(seamX));
      ctx.fillStyle = 'rgba(0, 28, 22, 0.065)';
      ctx.fillRect(x - 1, 0, 2, h);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.fillRect(x + 1, 0, 1, h);
    }

    // 細緻防滑地墊顆粒（批次填色大幅縮短啟動繪製時間）
    const grainN = mobile ? 1400 : 3200;
    ctx.fillStyle = 'rgba(0, 28, 20, 0.025)';
    for (let i = 0; i < grainN; i++) ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.028)';
    for (let i = 0; i < grainN; i++) ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);

    // 地墊外緣細飾線
    ctx.strokeStyle = 'rgba(145, 232, 204, 0.22)';
    ctx.lineWidth = 4;
    ctx.strokeRect(16, 16, w - 32, h - 32);

    // 兩端緩衝區低調賽事水印（像正式公開賽地墊）
    const drawEndBrand = (zCenter, flip) => {
      ctx.save();
      ctx.translate(px(0), pz(zCenter));
      if (flip) ctx.rotate(Math.PI);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.font = '900 40px "Segoe UI", "Microsoft JhengHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SMASH CROSS', 0, 0);
      ctx.restore();
    };
    drawEndBrand(-7.42, false);
    drawEndBrand(7.42, true);

    // 場地白線（先畫極細深色底邊再畫亮白線，邊緣銳利有立體感）
    const lw = 0.045;
    const drawLines = (color, pad = 0) => {
      ctx.fillStyle = color;
      const w2 = lw + pad;
      const hLine = (z, x1, x2) => ctx.fillRect(px(x1 - w2 / 2), pz(z) - (w2 * sz) / 2, (x2 - x1 + w2) * sx, w2 * sz);
      const vLine = (x, z1, z2) => ctx.fillRect(px(x) - (w2 * sx) / 2, pz(z1 - w2 / 2), w2 * sx, (z2 - z1 + w2) * sz);
      for (const s of [-1, 1]) {
        hLine(s * L, -D, D);        // 底線
        hLine(s * SS, -D, D);       // 前發球線
        hLine(s * LS, -D, D);       // 雙打後發球線
        vLine(s * D, -L, L);        // 雙打邊線
        vLine(s * S, -L, L);        // 單打邊線
      }
      vLine(0, SS, L);              // 中線
      vLine(0, -L, -SS);
    };
    drawLines('rgba(8, 42, 32, 0.28)', 0.014);
    drawLines('#f6f9f2', 0);
  });
}

function netTexture() {
  const tex = canvasTexture(32, 32, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(20,24,34,0.92)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(1.5, 0); ctx.lineTo(1.5, h);
    ctx.moveTo(0, 1.5); ctx.lineTo(w, 1.5);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(3.2, 0); ctx.lineTo(3.2, h);
    ctx.moveTo(0, 3.2); ctx.lineTo(w, 3.2);
    ctx.stroke();
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6.1 / 0.042, 0.76 / 0.042);
  tex.anisotropy = 8;
  return tex;
}

function createNet() {
  const g = new THREE.Group();
  const D = COURT.halfWidthDoubles;
  const centerTop = COURT.netCenterHeight;
  const sag = COURT.postHeight - centerTop;     // 網頂兩端 1.55m、中央自然微垂至 1.524m
  const netTopAt = (x) => centerTop + sag * Math.pow(x / D, 2);

  // 帶自然微垂弧度的網面
  const netGeo = new THREE.PlaneGeometry(D * 2, 0.76, 24, 1);
  const np = netGeo.attributes.position;
  for (let i = 0; i < np.count; i++) {
    const x = np.getX(i), y = np.getY(i);
    np.setY(i, y + (netTopAt(x) - 0.38));
  }
  netGeo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    netGeo,
    new THREE.MeshBasicMaterial({ map: netTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false }),
  );
  g.add(mesh);

  // 白色頂帶（跟著微垂弧度）
  const white = toon('#f8fafc');
  const tapeGeo = new THREE.BoxGeometry(D * 2, 0.075, 0.022, 24, 1, 1);
  const tp = tapeGeo.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), y = tp.getY(i);
    tp.setY(i, y + (netTopAt(x) - 0.0375));
  }
  tapeGeo.computeVertexNormals();
  const tape = new THREE.Mesh(tapeGeo, white);
  tape.castShadow = true;
  g.add(tape);

  // 頂帶細車縫線 & 下緣收邊繩（皆沿著微垂弧度）
  const stitchGeo = new THREE.BoxGeometry(D * 2, 0.008, 0.025, 24, 1, 1);
  const sp = stitchGeo.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i), y = sp.getY(i);
    sp.setY(i, y + (netTopAt(x) - 0.068));
  }
  stitchGeo.computeVertexNormals();
  g.add(new THREE.Mesh(stitchGeo, toon('#cfd9ea')));

  const cordGeo = new THREE.BoxGeometry(D * 2, 0.016, 0.014, 24, 1, 1);
  const cp = cordGeo.attributes.position;
  for (let i = 0; i < cp.count; i++) {
    const x = cp.getX(i), y = cp.getY(i);
    cp.setY(i, y + (netTopAt(x) - 0.76));
  }
  cordGeo.computeVertexNormals();
  g.add(new THREE.Mesh(cordGeo, toon('#1e2330')));

  // 專業比賽網柱（雙色金屬柱身、拉緊絞盤、配重底座與側輪、綁網束帶）
  const postMat = toon('#eef3fa');
  const darkMetal = toon('#24304d');
  const accentMat = toon('#e2394a');
  const goldMat = toon('#ffd24a');
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.036, COURT.postHeight, 14), postMat);
    post.position.set(s * D, COURT.postHeight / 2, 0);
    post.castShadow = true;
    g.add(post);

    // 下段深色護套與紅白配色環
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.044, 0.36, 14), darkMetal);
    sleeve.position.set(s * D, 0.22, 0);
    g.add(sleeve);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.04, 14), accentMat);
    collar.position.set(s * D, 0.42, 0);
    g.add(collar);

    // 頂部滑輪蓋
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.042, 0.05, 14), accentMat);
    cap.position.set(s * D, COURT.postHeight + 0.01, 0);
    g.add(cap);
    const pulley = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 8), goldMat);
    pulley.position.set(s * D, COURT.postHeight + 0.04, 0);
    g.add(pulley);

    // 外側張力絞盤盒
    const winch = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.07), darkMetal);
    winch.position.set(s * (D + 0.05), 1.02, 0);
    g.add(winch);

    // 賽事移動配重底座 + 小滾輪
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.34), darkMetal);
    base.position.set(s * (D + 0.16), 0.045, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);
    const baseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.35), accentMat);
    baseStripe.position.set(s * (D + 0.16), 0.085, 0);
    g.add(baseStripe);
    for (const wz of [-0.12, 0.12]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12), toon('#161b28'));
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(s * (D + 0.36), 0.045, wz);
      g.add(wheel);
    }

    // 側邊白帶與綁網束帶
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.76, 0.018), white);
    side.position.set(s * (D - 0.018), COURT.postHeight - 0.38, 0);
    g.add(side);
    for (const sy of [COURT.postHeight - 0.08, COURT.postHeight - 0.4, COURT.postHeight - 0.72]) {
      const strap = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.006, 6, 14), darkMetal);
      strap.rotation.x = Math.PI / 2;
      strap.position.set(s * D, sy, 0);
      g.add(strap);
    }
  }
  return g;
}

export function createCourt(renderer, mobile = false) {
  const g = new THREE.Group();

  const tex = courtTexture(mobile);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const matMaterial = new THREE.MeshPhongMaterial({
    color: '#ffffff',
    map: tex,
    shininess: 22,
    specular: new THREE.Color('#224239'),
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 2,
  });
  const mat = new THREE.Mesh(new THREE.PlaneGeometry(MAT_W, MAT_L), matMaterial);
  mat.rotation.x = -Math.PI / 2;
  mat.position.y = 0.006;
  mat.receiveShadow = true;
  g.add(mat);

  // 地墊立體收邊壓條（讓綠色比賽墊有鋪在地上的厚實層次）
  const edgeMat = toon('#113b36');
  const edgeH = 0.014, edgeT = 0.07;
  for (const s of [-1, 1]) {
    const hEdge = new THREE.Mesh(new THREE.BoxGeometry(MAT_W + edgeT * 2, edgeH, edgeT), edgeMat);
    hEdge.position.set(0, edgeH / 2, s * (MAT_L / 2 + edgeT / 2));
    hEdge.receiveShadow = true;
    g.add(hEdge);
    const vEdge = new THREE.Mesh(new THREE.BoxGeometry(edgeT, edgeH, MAT_L), edgeMat);
    vEdge.position.set(s * (MAT_W / 2 + edgeT / 2), edgeH / 2, 0);
    vEdge.receiveShadow = true;
    g.add(vEdge);
  }

  g.add(createNet());
  return mergeStatic(g);
}
