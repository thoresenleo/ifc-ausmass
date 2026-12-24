// SPDX-License-Identifier: MIT
import {
  AmbientLight, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, EdgesGeometry, HemisphereLight, LineBasicMaterial,
  LineSegments, Mesh, MeshBasicMaterial, MeshLambertMaterial, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

const INK = 0x1d2327, KEPT = 0xb8481a, CUT = 0x1f6f8b;
const NEUTRAL = { wall: 0xded9d2, slab: 0xc9cbca, linear: 0xb9bdbd, body: 0xb9bdbd, piece: 0xa9c0c9, space: 0xe9d9b0, other: 0xd8d8d6 };

export class Viewer {
  constructor(host, onPick) {
    this.host = host;
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.append(this.renderer.domElement);
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(40, 1, 0.1, 5000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener("change", () => this.draw());
    const sun = new DirectionalLight(0xffffff, 1.5); sun.position.set(-3, -5, 8);
    this.scene.add(new AmbientLight(0xffffff, 1.1), new HemisphereLight(0xffffff, 0xcfcac2, 1), sun);
    new ResizeObserver(() => this.resize()).observe(host);
    let down = null;
    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
    canvas.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const r = canvas.getBoundingClientRect(), ray = new Raycaster();
      ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
      for (const mesh of [this.solid, this.ghost]) {
        if (!mesh) continue;
        const hit = ray.intersectObject(mesh, false)[0];
        if (hit) return onPick(this.elementAt(hit.face.a));
      }
      onPick(null);
    });
  }

  elementAt(vertex) {
    let lo = 0, hi = this.ranges.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.ranges[mid].start <= vertex) lo = mid; else hi = mid - 1; }
    return this.ranges[lo].element;
  }

  clear() {
    for (const o of [this.solid, this.ghost, this.lines, this.ghostLines, ...(this.holes || [])]) if (o) { this.scene.remove(o); o.geometry.dispose(); o.material.dispose(); }
    this.solid = this.ghost = this.lines = this.ghostLines = null; this.holes = [];
  }

  load(elements) {
    this.clear();
    const total = elements.reduce((s, e) => s + e.tris.length, 0);
    const position = new Float32Array(total), colour = new Float32Array(total), c = new Color();
    this.ranges = [];
    let at = 0;
    for (const element of elements) {
      position.set(element.tris, at);
      c.setHex(NEUTRAL[element.kind] ?? NEUTRAL.other);
      for (let i = 0; i < element.tris.length; i += 3) { colour[at + i] = c.r; colour[at + i + 1] = c.g; colour[at + i + 2] = c.b; }
      this.ranges.push({ element, start: at / 3, count: element.tris.length / 3 });
      at += element.tris.length;
    }
    const make = (material) => {
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(position, 3));
      g.setAttribute("color", new BufferAttribute(colour, 3));
      const m = new Mesh(g, material);
      this.scene.add(m);
      return m;
    };
    this.solid = make(new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    this.ghost = make(new MeshBasicMaterial({ color: 0x9aa0a0, transparent: true, opacity: 0.07, depthWrite: false, side: DoubleSide }));
    this.edges = null;
    // Outlines make the model readable, but cost too much on very large ones.
    if (total / 9 < 400000) {
      this.edges = new Map();
      for (const e of elements) {
        const g = new BufferGeometry(); g.setAttribute("position", new BufferAttribute(e.tris, 3));
        this.edges.set(e, new EdgesGeometry(g, 25).attributes.position.array); g.dispose();
      }
    }
    this.solid.geometry.computeBoundingSphere();
    this.show(null, [], null);
    this.home();
  }

  /** focus: set of elements in front, or null for the whole model */
  show(focus, holes, selected) {
    if (!this.solid) return;
    const front = [], back = [], frontLines = [], backLines = [];
    for (const r of this.ranges) {
      const isFront = focus ? focus.has(r.element) : r.element.kind !== "space";
      if (!isFront && r.element.kind === "space") continue;
      (isFront ? front : back).push(r);
      const lines = this.edges?.get(r.element);
      if (lines) (isFront ? frontLines : backLines).push(lines);
    }
    const index = (ranges) => {
      const out = new Uint32Array(ranges.reduce((s, r) => s + r.count, 0));
      let at = 0;
      for (const r of ranges) for (let i = 0; i < r.count; i++) out[at++] = r.start + i;
      return new BufferAttribute(out, 1);
    };
    this.solid.geometry.setIndex(index(front));
    this.ghost.geometry.setIndex(index(back));
    for (const o of [this.lines, this.ghostLines, ...this.holes]) if (o) { this.scene.remove(o); o.geometry.dispose(); o.material.dispose(); }
    const join = (list) => { const out = new Float32Array(list.reduce((s, l) => s + l.length, 0)); let at = 0; for (const l of list) { out.set(l, at); at += l.length; } return out; };
    const wires = (list, colour, opacity) => {
      if (!list.length) return null;
      const g = new BufferGeometry(); g.setAttribute("position", new BufferAttribute(join(list), 3));
      const l = new LineSegments(g, new LineBasicMaterial({ color: colour, transparent: true, opacity })); this.scene.add(l);
      return l;
    };
    this.lines = wires(frontLines, INK, 0.6);
    this.ghostLines = wires(backLines, INK, 0.12);
    this.holes = [];
    for (const [kind, colour, opacity] of [["kept", KEPT, 0.6], ["cut", CUT, 0.35]]) {
      const list = holes.filter((h) => h.kind === kind).flatMap((h) => h.tris);
      if (!list.length) continue;
      const g = new BufferGeometry(); g.setAttribute("position", new BufferAttribute(join(list), 3));
      const m = new Mesh(g, new MeshBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false, side: DoubleSide }));
      m.renderOrder = 2; this.scene.add(m); this.holes.push(m);
    }
    if (selected && this.edges) { const l = wires([this.edges.get(selected)], KEPT, 1); if (l) { l.material.depthTest = false; l.renderOrder = 3; this.holes.push(l); } }
    this.draw();
  }

  home() { this.look(this.ranges.map((r) => r.element), new Vector3(0.62, 0.75, -0.55)); }

  focus(elements) { this.look(elements, this.camera.getWorldDirection(new Vector3())); }

  /** Moves the camera along `direction` so that the elements just fill the window. */
  look(elements, direction) {
    const forward = direction.clone().normalize(), right = new Vector3().crossVectors(forward, this.camera.up).normalize(), up = new Vector3().crossVectors(right, forward);
    const v = Math.tan((this.camera.fov * Math.PI) / 360) * 0.86, h = v * (this.camera.aspect || 1), p = new Vector3();
    let r = -Infinity, l = -Infinity, t = -Infinity, b = -Infinity, near = Infinity, far = -Infinity;
    for (const e of elements) for (let i = 0; i < e.tris.length; i += 3) {
      p.fromArray(e.tris, i);
      const x = p.dot(right), y = p.dot(up), z = p.dot(forward);
      r = Math.max(r, x - h * z); l = Math.max(l, -x - h * z); t = Math.max(t, y - v * z); b = Math.max(b, -y - v * z);
      near = Math.min(near, z); far = Math.max(far, z);
    }
    if (near > far) return;
    const z = Math.min(-(r + l) / (2 * h), -(t + b) / (2 * v), near - 0.5), size = far - z;
    this.camera.position.set(0, 0, 0).addScaledVector(right, (r - l) / 2).addScaledVector(up, (t - b) / 2).addScaledVector(forward, z);
    this.controls.target.copy(this.camera.position).addScaledVector(forward, (near + far) / 2 - z);
    this.camera.near = size / 1000; this.camera.far = size * 50; this.camera.updateProjectionMatrix();
    this.controls.update();
    this.draw();
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.draw();
  }

  draw() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => { this.pending = 0; this.renderer.render(this.scene, this.camera); });
  }
}
