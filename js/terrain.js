/*
 * Live topographic map: the itch.io contour pattern, rebuilt in 3D.
 * - Contour lines are drawn analytically in the fragment shader (crisp at any zoom).
 * - The cursor raises a hill; on touch devices the hill wanders on its own.
 * - Scrolling flies the camera over the map.
 * If WebGL is unavailable, the page keeps the static contour pattern.
 */
import * as THREE from "three";

const canvas = document.getElementById("terrain");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const coarse = window.matchMedia("(pointer: coarse)").matches;

const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

// ---- shared noise -------------------
const NOISE_GLSL = /* glsl */ `
vec3 permute(vec3 x){ return mod(((x*34.0)+1.0)*x, 289.0); }
float snoise(vec2 v){
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
  m = m*m; m = m*m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
  vec3 g;
  g.x  = a0.x  * x0.x   + h.x  * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}
uniform float uTime;
uniform vec2  uOffset;
uniform vec2  uMouse;
uniform float uMouseStrength;
uniform float uAmp;
float terrainHeight(vec2 local){
  vec2 p = local + uOffset;
  float t = uTime * 0.035;
  float h = snoise(p * 0.085 + vec2(t, t * 0.6));
  h += 0.5  * snoise(p * 0.17 - vec2(t * 0.8, 0.0) + 11.3);
  h += 0.18 * snoise(p * 0.40 + vec2(0.0, t) - 4.7);
  float d = distance(local, uMouse);
  h += uMouseStrength * 1.5 * exp(-d * d * 0.09);
  return h * uAmp;
}
`;


// ---- setup -----------------------------------------------------------------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
} catch (e) {
  renderer = null;
}

if (renderer && renderer.capabilities.isWebGL2) {
  start();
}

function start() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  const camBase = new THREE.Vector3(0, 12.5, 11);
  const lookBase = new THREE.Vector3(0, 0, -1.5);

  const uniforms = {
    uTime: { value: 0 },
    uOffset: { value: new THREE.Vector2(0, 0) },
    uMouse: { value: new THREE.Vector2(0, 0) },
    uMouseStrength: { value: 0 },
    uAmp: { value: 1.55 },
    uDensity: { value: 3.2 },
    uBg: { value: rgb("#EA5A3B") },
    uLine: { value: rgb("#B23F26") },
    uCream: { value: rgb("#FFE3D6") },
    uFog: { value: new THREE.Vector2(11, 30) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      ${NOISE_GLSL}
      varying float vH;
      varying vec3 vWorld;
      varying vec2 vLocal;
      void main(){
        vec3 pos = position;
        pos.z = terrainHeight(pos.xy);
        vH = pos.z;
        vLocal = pos.xy;
        vec4 world = modelMatrix * vec4(pos, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDensity;
      uniform vec3 uBg, uLine, uCream;
      uniform vec2 uFog;
      uniform vec2 uMouse;
      uniform float uMouseStrength;
      varying float vH;
      varying vec3 vWorld;
      varying vec2 vLocal;

      float contour(float v, float width){
        float fw = fwidth(v);
        float d = 0.5 - abs(fract(v) - 0.5);           // distance to nearest integer
        float line = 1.0 - smoothstep(0.0, fw * width, d);
        return line * (1.0 - smoothstep(0.35, 0.9, fw)); // fade where lines would alias
      }

      void main(){
        float l = vH * uDensity;
        float minor = contour(l, 1.6);
        float major = contour(l / 5.0, 2.6);

        // gentle relief shading from screen-space normal
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float light = dot(n, normalize(vec3(-0.45, 0.85, 0.35)));
        vec3 col = uBg * (0.93 + 0.1 * light);

        // lines near the cursor glow cream
        float near = uMouseStrength * exp(-pow(distance(vLocal, uMouse), 2.0) * 0.06);
        vec3 lineCol = mix(uLine, uCream, near * 0.85);

        col = mix(col, lineCol * 0.92, minor);
        col = mix(col, mix(uLine * 0.88, uCream, near), major * 0.9);

        float dist = distance(cameraPosition, vWorld);
        float fog = smoothstep(uFog.x, uFog.y, dist);
        gl_FragColor = vec4(mix(col, uBg, fog), 1.0);
      }
    `,
    extensions: { derivatives: true },
  });

  const seg = coarse ? 170 : 300;
  const geometry = new THREE.PlaneGeometry(70, 70, seg, seg);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.frustumCulled = false;
  scene.add(mesh);

  // ---- interaction -----------------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const ndc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const mouseTarget = new THREE.Vector2(0, 0);
  let lastPointer = -1e9;
  let strengthTarget = 0;

  function pointerToGround(x, y) {
    ndc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    if (raycaster.ray.intersectPlane(ground, hit)) {
      mouseTarget.set(hit.x, -hit.z); // world -> plane local (plane is rotated -90° on X)
      lastPointer = performance.now();
      strengthTarget = 1;
    }
  }
  if (!reduceMotion) {
    window.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse") pointerToGround(e.clientX, e.clientY);
    }, { passive: true });
    document.addEventListener("pointerleave", () => { lastPointer = -1e9; });
  }

  // ---- resize / scroll ---------------------------------------------------------
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // portrait screens: pull back a bit so the relief still reads
    camera.fov = camera.aspect < 0.8 ? 52 : 40;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize);
  resize();

  let scrollY = window.scrollY;
  window.addEventListener("scroll", () => { scrollY = window.scrollY; if (reduceMotion) render(0); }, { passive: true });

  // ---- loop ------------------------------------------------------------------
  const clock = new THREE.Clock();
  let running = true;
  let elapsed = 0;

  function render(dt) {
    elapsed += dt;
    uniforms.uTime.value = elapsed;

    // fly over the map as the page scrolls (in plane-local units)
    uniforms.uOffset.value.y = scrollY * 0.012;

    const now = performance.now();
    if (now - lastPointer > 2500) {
      // idle / touch: the hill wanders on a slow lissajous path
      const t = elapsed * 0.18;
      mouseTarget.set(Math.sin(t * 1.3) * 7, Math.cos(t) * 4 + 2);
      strengthTarget = reduceMotion ? 0 : 0.75;
    }
    const k = 1 - Math.exp(-dt * 4);
    uniforms.uMouse.value.lerp(mouseTarget, k);
    uniforms.uMouseStrength.value += (strengthTarget - uniforms.uMouseStrength.value) * k;

    // subtle camera drift toward the cursor
    const ox = (uniforms.uMouse.value.x / 20) * 0.8;
    camera.position.set(camBase.x + ox, camBase.y, camBase.z);
    camera.lookAt(lookBase);

    renderer.render(scene, camera);
  }

  function loop() {
    if (!running) return;
    render(Math.min(clock.getDelta(), 0.05));
    requestAnimationFrame(loop);
  }

  document.addEventListener("visibilitychange", () => {
    if (reduceMotion) return;
    running = !document.hidden;
    if (running) { clock.getDelta(); loop(); }
  });

  if (reduceMotion) {
    window.addEventListener("resize", () => render(0));
    elapsed = 8;
    render(0);
  } else {
    loop();
  }

  document.body.classList.add("webgl");
}
