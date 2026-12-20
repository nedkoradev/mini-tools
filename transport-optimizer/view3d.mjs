// 3D load view: real proportions, orbit, preset angles, dimension labels.
// Lab axes: x = width, y = length, z = height. Three.js: x, z = length, y = height.
import * as THREE from 'three';
import {OrbitControls} from './vendor/OrbitControls.js';

export const THICK_COLORS = {3: 0xe8d9a8, 10: 0xc9b3e0, 16: 0x9cc9a6, 18: 0x82abc9, 25: 0xe0a77d, 38: 0x8c8f99};
export function colorFor(h) {
  return THICK_COLORS[h] ?? 0xa8b8c8;
}

function label(text, color = '#14324f') {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = '600 44px system-ui,sans-serif';
  c.width = Math.ceil(ctx.measureText(text).width) + 24;
  c.height = 60;
  ctx.font = '600 44px system-ui,sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 12, 31);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({map: tex, depthTest: false}));
  s.userData.aspect = c.width / c.height;
  s.renderOrder = 10;
  return s;
}

function line(points, color, dashed = false) {
  const g = new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(...p)));
  const m = dashed ? new THREE.LineDashedMaterial({color, dashSize: 25, gapSize: 18}) : new THREE.LineBasicMaterial({color});
  const l = new THREE.Line(g, m);
  if (dashed) l.computeLineDistances();
  return l;
}

export class LoadView {
  constructor(host) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: true});
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0xf4f7fa);
    host.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(1, 2, 1.4);
    this.scene.add(sun);
    this.camera = new THREE.PerspectiveCamera(35, 1.6, 10, 100000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.addEventListener('change', () => this.render());
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.sprites = [];
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }
  resize() {
    const w = this.host.clientWidth || 600, h = this.host.clientHeight || 375;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }
  clear() {
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      o.traverse?.(x => { x.geometry?.dispose(); x.material?.map?.dispose(); x.material?.dispose?.(); });
    }
    this.sprites = [];
  }
  addLabel(text, pos, size, color) {
    const s = label(text, color);
    s.position.set(...pos);
    s.userData.size = size;
    s.scale.set(size * s.userData.aspect, size, 1);
    this.group.add(s);
    this.sprites.push(s);
  }
  show(load, area, highlight = null) {
    this.clear();
    this.area = area;
    const {w: W, d: D, h: H} = area;
    const g = this.group;
    // Deck and limits.
    const deck = new THREE.Mesh(new THREE.BoxGeometry(W, 4, D), new THREE.MeshLambertMaterial({color: 0xc6d3e0}));
    deck.position.set(W / 2, -2, D / 2);
    g.add(deck);
    const box = [[0, 0], [W, 0], [W, D], [0, D], [0, 0]];
    g.add(line(box.map(([x, y]) => [x, H, y]), 0x3275b4, true));
    for (const [x, y] of box.slice(0, 4)) g.add(line([[x, 0, y], [x, H, y]], 0x3275b4, true));
    const items = load || [];
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const edges = new THREE.EdgesGeometry(geo);
    for (const p of items) {
      const hl = highlight != null && p.z === highlight;
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({color: hl ? 0xf2b134 : colorFor(p.h)}));
      m.scale.set(p.w, p.h, p.d);
      m.position.set(p.x + p.w / 2, p.z + p.h / 2, p.y + p.d / 2);
      g.add(m);
      const e = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({color: 0x2c4a66}));
      e.scale.copy(m.scale);
      e.position.copy(m.position);
      g.add(e);
    }
    // Used envelope and dimensions.
    const size = Math.max(W, D, H) * 0.045;
    if (items.length) {
      const x0 = Math.min(...items.map(p => p.x)), x1 = Math.max(...items.map(p => p.x + p.w));
      const y0 = Math.min(...items.map(p => p.y)), y1 = Math.max(...items.map(p => p.y + p.d));
      const z1 = Math.max(...items.map(p => p.z + p.h));
      const env = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
      g.add(line(env.map(([x, y]) => [x, z1, y]), 0xc0392b));
      const off = size * 1.6;
      g.add(line([[0, 0, D + off], [W, 0, D + off]], 0x14324f));
      g.add(line([[x0, 0, D + off * 2], [x1, 0, D + off * 2]], 0xc0392b));
      this.addLabel(`X ${x1 - x0} / ${W} мм`, [W / 2, 0, D + off * 2.6], size);
      g.add(line([[W + off, 0, 0], [W + off, 0, D]], 0x14324f));
      this.addLabel(`Y ${y1 - y0} / ${D} мм`, [W + off * 2.8, 0, D / 2], size);
      g.add(line([[W + off, 0, D], [W + off, H, D]], 0x3275b4));
      g.add(line([[W + off, 0, D + 1], [W + off, z1, D + 1]], 0xc0392b));
      this.addLabel(`Z ${z1} / ${H} мм`, [W + off * 2.8, z1, D], size, '#a12a1e');
      this.addLabel(`свободно ${H - z1} мм`, [W + off * 2.8, (z1 + H) / 2 + size, D], size * 0.8, '#3275b4');
    }
    this.controls.target.set(W / 2, Math.min(H, 400) / 2, D / 2);
    if (!this.viewSet) this.preset('iso');
    else { this.controls.update(); this.render(); }
  }
  preset(kind) {
    if (!this.area) return;
    this.viewSet = true;
    const {w: W, d: D, h: H} = this.area;
    const r = Math.max(W, D, H) * (kind === 'iso' || kind === 'back' ? 2.6 : 2.2);
    const t = this.controls.target;
    const dir = {
      iso: [0.85, 0.75, 1.1], front: [0, 0.12, 1], side: [1, 0.12, 0], top: [0.0001, 1, 0.0001], back: [-0.8, 0.6, -1],
    }[kind] || [1, 1, 1];
    const v = new THREE.Vector3(...dir).normalize().multiplyScalar(r);
    this.camera.position.set(t.x + v.x, t.y + v.y, t.z + v.z);
    this.camera.up.set(0, 1, 0);
    this.controls.update();
    this.render();
  }
  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
