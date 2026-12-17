import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RotateCcw } from 'lucide-react';
import { computeParcel3DMetrics, normalizeStudioType } from '../../utils/listingStudio3DMath';

const STUDIO_LABELS = {
  physical: { title: 'Physical Product', caption: 'Shipped to the buyer' },
  digital: { title: 'Digital Product', caption: 'Downloadable file' },
  service: { title: 'Service Offering', caption: 'Delivery and revisions' },
  external: { title: 'External Listing', caption: 'Link to another store' },
};

function detectSoftwareWebGL() {
  if (typeof document === 'undefined') return true;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createContactShadowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.5);
  grad.addColorStop(0, 'rgba(28, 22, 12, 0.58)');
  grad.addColorStop(0.55, 'rgba(28, 22, 12, 0.22)');
  grad.addColorStop(1, 'rgba(28, 22, 12, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function createPaperBumpTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 2400; i += 1) {
    const x = (i * 73) % size;
    const y = (i * 137) % size;
    const shade = 112 + ((i * 29) % 34);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(x, y, 2, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  return texture;
}

function createFolioScreenTexture(maxAnisotropy) {
  const w = 512;
  const h = 384;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#faf7ef';
  ctx.fillRect(0, 0, w, h);

  // Header hairline & warm gold bar
  ctx.fillStyle = '#e8d8b0';
  ctx.fillRect(28, 28, w - 56, 48);
  ctx.fillStyle = '#c9a227';
  ctx.fillRect(42, 44, 110, 14);
  ctx.fillStyle = '#756b4e';
  ctx.fillRect(w - 110, 46, 54, 10);

  // Layout hero card & typography lines
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(28, 96, 210, 180);
  ctx.strokeStyle = 'rgba(43,36,22,0.16)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 96, 210, 180);

  ctx.fillStyle = '#c9a227';
  ctx.beginPath();
  ctx.arc(133, 186, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2b2416';
  ctx.beginPath();
  ctx.arc(133, 186, 18, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < 5; i += 1) {
    ctx.fillStyle = i === 0 ? '#2b2416' : '#8a7e5b';
    ctx.fillRect(262, 106 + i * 30, i === 0 ? 190 : 160 - (i % 2) * 32, i === 0 ? 16 : 9);
  }

  // Bottom bar
  ctx.fillStyle = '#2b2416';
  ctx.fillRect(28, 304, w - 56, 46);
  ctx.fillStyle = '#f3efe0';
  ctx.fillRect(48, 322, 130, 10);
  ctx.fillStyle = '#c9a227';
  ctx.fillRect(w - 134, 315, 84, 24);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  return texture;
}

function createCompassDialTexture(maxAnisotropy) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  ctx.fillStyle = '#faf7ef';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#c9a227';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(cx, cy, 224, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(43, 36, 22, 0.22)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 184, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 60; i += 1) {
    const angle = (i / 60) * Math.PI * 2;
    const isMajor = i % 5 === 0;
    const r0 = isMajor ? 184 : 198;
    const r1 = 214;
    ctx.strokeStyle = isMajor ? '#2b2416' : 'rgba(43, 36, 22, 0.35)';
    ctx.lineWidth = isMajor ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.stroke();
  }

  // Cardinal gold diamonds
  ctx.fillStyle = '#c9a227';
  for (let i = 0; i < 4; i += 1) {
    const angle = (i / 4) * Math.PI * 2;
    ctx.save();
    ctx.translate(cx + Math.cos(angle) * 145, cy + Math.sin(angle) * 145);
    ctx.rotate(angle + Math.PI / 4);
    ctx.fillRect(-8, -8, 16, 16);
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  return texture;
}

function buildRoundedPlateShape(width, height, radius) {
  const s = new THREE.Shape();
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

/**
 * Builds the 4 composite (6–10 part) sculptural models for the Welcome Showcase,
 * plus the dynamic dimension-scaled parcel box for Physical Details.
 */
function buildStudioModels({ isSoftwareGl, maxAnisotropy, sharedTextures }) {
  const craftPaperMat = new THREE.MeshStandardMaterial({
    color: 0xdec89c,
    roughness: 0.84,
    metalness: 0.02,
    bumpMap: sharedTextures.paperBump,
    bumpScale: 0.015,
  });
  const warmLidMat = new THREE.MeshStandardMaterial({
    color: 0xecdec0,
    roughness: 0.78,
    metalness: 0.02,
    bumpMap: sharedTextures.paperBump,
    bumpScale: 0.012,
  });
  const satinRibbonMat = new THREE.MeshStandardMaterial({
    color: 0x6b7a3a,
    roughness: 0.36,
    metalness: 0.22,
  });
  const brushedGoldMat = isSoftwareGl
    ? new THREE.MeshStandardMaterial({
        color: 0xd4ae38,
        roughness: 0.26,
        metalness: 0.86,
      })
    : new THREE.MeshPhysicalMaterial({
        color: 0xd4ae38,
        roughness: 0.2,
        metalness: 0.92,
        clearcoat: 0.4,
        clearcoatRoughness: 0.18,
      });
  const darkBronzeMat = new THREE.MeshStandardMaterial({
    color: 0x322b1d,
    roughness: 0.34,
    metalness: 0.78,
  });
  const ivoryCeramicMat = isSoftwareGl
    ? new THREE.MeshStandardMaterial({
        color: 0xe9dec4,
        roughness: 0.32,
        metalness: 0.06,
      })
    : new THREE.MeshPhysicalMaterial({
        color: 0xf2e9d5,
        roughness: 0.22,
        metalness: 0.04,
        clearcoat: 0.65,
        clearcoatRoughness: 0.15,
      });
  const crystalGlassMat = isSoftwareGl
    ? new THREE.MeshStandardMaterial({
        color: 0xe8d089,
        roughness: 0.18,
        metalness: 0.25,
        transparent: true,
        opacity: 0.74,
        depthWrite: false,
      })
    : new THREE.MeshPhysicalMaterial({
        color: 0xf5e8be,
        roughness: 0.12,
        metalness: 0.05,
        transmission: 0.72,
        transparent: true,
        opacity: 0.92,
        ior: 1.52,
        thickness: 0.6,
        clearcoat: 1.0,
        depthWrite: true,
      });
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: sharedTextures.folioScreen,
    roughness: 0.25,
    metalness: 0.05,
  });
  const dialMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: sharedTextures.compassDial,
    roughness: 0.3,
    metalness: 0.05,
  });

  // ── 1. PHYSICAL: Artisan Craft Parcel (9 parts, grounded at y = 0) ────────
  const physicalGroup = new THREE.Group();
  const parcelCore = new THREE.Group(); // Scaled dynamically in parcel mode
  const boxBody = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.76, 0.94), craftPaperMat);
  boxBody.position.y = 0.38;
  boxBody.castShadow = true;
  boxBody.receiveShadow = true;
  parcelCore.add(boxBody);

  const boxLid = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.18, 1.0), warmLidMat);
  boxLid.position.y = 0.82;
  boxLid.castShadow = true;
  boxLid.receiveShadow = true;
  parcelCore.add(boxLid);

  const ribbonX = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.93, 0.15), satinRibbonMat);
  ribbonX.position.y = 0.465;
  ribbonX.castShadow = true;
  parcelCore.add(ribbonX);

  const ribbonZ = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.93, 1.02), satinRibbonMat);
  ribbonZ.position.y = 0.465;
  ribbonZ.castShadow = true;
  parcelCore.add(ribbonZ);

  // Wax/brass seal medallion on top
  const sealBase = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.05, 28), brushedGoldMat);
  sealBase.position.y = 0.955;
  sealBase.castShadow = true;
  parcelCore.add(sealBase);

  const sealRim = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.02, 14, 28), darkBronzeMat);
  sealRim.rotation.x = Math.PI / 2;
  sealRim.position.y = 0.985;
  parcelCore.add(sealRim);

  // Corner brass guards (4 subtle accents)
  const cornerGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const corners = [
    [-0.58, 0.05, -0.47],
    [0.58, 0.05, -0.47],
    [-0.58, 0.05, 0.47],
    [0.58, 0.05, 0.47],
  ];
  corners.forEach(([x, y, z]) => {
    const corner = new THREE.Mesh(cornerGeo, brushedGoldMat);
    corner.position.set(x, y, z);
    parcelCore.add(corner);
  });

  // Hanging brass SKU tag tilted on the front-right edge
  const tagMesh = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.025), brushedGoldMat);
  tagMesh.position.set(0.38, 0.68, 0.54);
  tagMesh.rotation.set(0.15, 0.25, -0.28);
  tagMesh.castShadow = true;
  parcelCore.add(tagMesh);

  physicalGroup.add(parcelCore);
  physicalGroup.userData.parcelCore = parcelCore;

  // ── 2. DIGITAL: Illuminated Studio Folio & Floating Cards (7 parts) ───────
  const digitalGroup = new THREE.Group();
  const standBase = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 0.09, 32), darkBronzeMat);
  standBase.position.y = 0.045;
  standBase.castShadow = true;
  standBase.receiveShadow = true;
  digitalGroup.add(standBase);

  const standNeck = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.14), brushedGoldMat);
  standNeck.position.set(0, 0.24, -0.08);
  standNeck.rotation.x = -0.18;
  digitalGroup.add(standNeck);

  const slateShape = buildRoundedPlateShape(1.36, 0.98, 0.1);
  const slateGeo = new THREE.ExtrudeGeometry(slateShape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.018,
    bevelSegments: 3,
  });
  slateGeo.center();
  const slateFrame = new THREE.Mesh(slateGeo, darkBronzeMat);
  slateFrame.position.set(0, 0.72, 0.02);
  slateFrame.rotation.x = -0.16;
  slateFrame.castShadow = true;
  digitalGroup.add(slateFrame);

  const screenPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.22, 0.84), screenMat);
  screenPlane.position.set(0, 0.725, 0.072);
  screenPlane.rotation.x = -0.16;
  digitalGroup.add(screenPlane);

  const goldBar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.035, 0.035), brushedGoldMat);
  goldBar.position.set(0, 1.24, -0.05);
  digitalGroup.add(goldBar);

  // Floating glass layer card
  const glassCard = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.36, 0.03), crystalGlassMat);
  glassCard.position.set(0.52, 0.96, 0.26);
  glassCard.rotation.set(-0.12, -0.28, 0.06);
  glassCard.renderOrder = 4;
  digitalGroup.add(glassCard);

  const glassClasp = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.014, 12, 24), brushedGoldMat);
  glassClasp.position.set(0.74, 1.1, 0.22);
  glassClasp.rotation.y = -0.28;
  digitalGroup.add(glassClasp);

  // ── 3. SERVICE: Studio Chronometer / Compass Pedestal (8 parts) ───────────
  const serviceGroup = new THREE.Group();
  const lathePoints = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.58, 0.0),
    new THREE.Vector2(0.54, 0.09),
    new THREE.Vector2(0.36, 0.16),
    new THREE.Vector2(0.24, 0.26),
    new THREE.Vector2(0.22, 0.32),
    new THREE.Vector2(0.0, 0.32),
  ];
  const pedestal = new THREE.Mesh(new THREE.LatheGeometry(lathePoints, 32), darkBronzeMat);
  pedestal.castShadow = true;
  pedestal.receiveShadow = true;
  serviceGroup.add(pedestal);

  const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.065, 18, 40), brushedGoldMat);
  bezel.position.set(0, 0.78, 0);
  bezel.castShadow = true;
  serviceGroup.add(bezel);

  const casing = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.12, 36), ivoryCeramicMat);
  casing.rotation.x = Math.PI / 2;
  casing.position.set(0, 0.78, -0.02);
  casing.castShadow = true;
  serviceGroup.add(casing);

  const dialFace = new THREE.Mesh(new THREE.CircleGeometry(0.46, 36), dialMat);
  dialFace.position.set(0, 0.78, 0.055);
  serviceGroup.add(dialFace);

  const hourHand = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.26, 0.02), darkBronzeMat);
  hourHand.position.set(-0.07, 0.86, 0.075);
  hourHand.rotation.z = 0.55;
  serviceGroup.add(hourHand);

  const minuteHand = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.34, 0.02), satinRibbonMat);
  minuteHand.position.set(0.09, 0.88, 0.085);
  minuteHand.rotation.z = -0.68;
  serviceGroup.add(minuteHand);

  const centerPin = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 16), brushedGoldMat);
  centerPin.position.set(0, 0.78, 0.095);
  serviceGroup.add(centerPin);

  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 18), brushedGoldMat);
  crown.position.set(0, 1.36, 0);
  serviceGroup.add(crown);

  // ── 4. EXTERNAL: Architectural Link Portal & Prism (7 parts) ──────────────
  const externalGroup = new THREE.Group();
  const steppedBase1 = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.68, 0.1, 6), ivoryCeramicMat);
  steppedBase1.position.y = 0.05;
  steppedBase1.castShadow = true;
  steppedBase1.receiveShadow = true;
  externalGroup.add(steppedBase1);

  const steppedBase2 = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.5, 0.1, 6), darkBronzeMat);
  steppedBase2.position.y = 0.15;
  steppedBase2.castShadow = true;
  externalGroup.add(steppedBase2);

  const linkRingA = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.075, 18, 40), brushedGoldMat);
  linkRingA.position.set(-0.2, 0.72, 0);
  linkRingA.rotation.set(0.2, 0.45, 0.35);
  linkRingA.castShadow = true;
  externalGroup.add(linkRingA);

  const linkRingB = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.075, 18, 40), satinRibbonMat);
  linkRingB.position.set(0.22, 0.78, 0);
  linkRingB.rotation.set(-0.25, -0.45, -0.35);
  linkRingB.castShadow = true;
  externalGroup.add(linkRingB);

  const prismCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.23, 0), crystalGlassMat);
  prismCore.position.set(0, 0.75, 0);
  prismCore.renderOrder = 4;
  externalGroup.add(prismCore);

  const orbitHalo = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.018, 12, 48), brushedGoldMat);
  orbitHalo.position.set(0, 0.75, 0);
  orbitHalo.rotation.set(Math.PI / 2.4, 0.25, 0);
  externalGroup.add(orbitHalo);

  return {
    models: {
      physical: physicalGroup,
      digital: digitalGroup,
      service: serviceGroup,
      external: externalGroup,
    },
    materials: [
      craftPaperMat,
      warmLidMat,
      satinRibbonMat,
      brushedGoldMat,
      darkBronzeMat,
      ivoryCeramicMat,
      crystalGlassMat,
      screenMat,
      dialMat,
    ],
  };
}

/**
 * Interactive Three.js Studio Stage for Lekhon Seller Product Listing.
 * - mode="showcase": Switches cleanly between Physical, Digital, Service, and External 3D sculptures.
 * - mode="parcel": Displays the interactive 3D parcel scaled live to entered L × W × H cm dimensions.
 */
export default function ListingStudio3D({
  activeType = 'physical',
  mode = 'showcase',
  isDark = false,
  dimensions = null,
  height = 290,
  className = '',
}) {
  const mountRef = useRef(null);
  const stateRef = useRef({
    activeType: normalizeStudioType(activeType),
    mode,
    isDark,
    dimensions,
  });
  const resetViewRef = useRef(() => {});
  const syncSceneRef = useRef(() => {});
  const [webglReady, setWebglReady] = useState(true);

  const normalizedType = normalizeStudioType(activeType);
  const parcelMetrics = mode === 'parcel' ? computeParcel3DMetrics(dimensions || {}) : null;

  useEffect(() => {
    stateRef.current = {
      activeType: normalizedType,
      mode,
      isDark,
      dimensions,
    };
    syncSceneRef.current();
  }, [normalizedType, mode, isDark, dimensions]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;

    const isSoftwareGl = detectSoftwareWebGL();
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'default',
      });
    } catch {
      setWebglReady(false);
      return undefined;
    }

    let lastWidth = Math.max(container.clientWidth || 320, 160);
    let lastHeight = Math.max(container.clientHeight || height, 160);

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(lastWidth, lastHeight);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, lastWidth / lastHeight, 0.1, 40);
    const defaultCamPos = new THREE.Vector3(2.05, 1.55, 2.35);
    const defaultTarget = new THREE.Vector3(0, 0.52, 0);
    camera.position.copy(defaultCamPos);
    camera.lookAt(defaultTarget);

    // Mandatory studio environment map via RoomEnvironment + PMREMGenerator
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(room, 0.04);
    room.dispose();
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Warm/cool studio lighting contrast
    const hemiLight = new THREE.HemisphereLight(0xdfe8f6, 0x7c6d52, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.05);
    keyLight.position.set(3.8, 5.2, 3.6);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 16;
    const d = 2.6;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xd2e2ff, 0.78);
    rimLight.position.set(-3.2, 2.8, -3.4);
    scene.add(rimLight);

    // Grounded studio plinth + contact shadow plane
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0xece3cc,
      roughness: 0.88,
      metalness: 0.04,
    });
    const plinthRimMat = new THREE.MeshStandardMaterial({
      color: 0xc9a227,
      roughness: 0.32,
      metalness: 0.75,
    });
    const plinthBase = new THREE.Mesh(new THREE.CylinderGeometry(1.36, 1.44, 0.14, 48), plinthMat);
    plinthBase.position.y = -0.07;
    plinthBase.receiveShadow = true;
    scene.add(plinthBase);

    const plinthRing = new THREE.Mesh(new THREE.TorusGeometry(1.36, 0.018, 12, 48), plinthRimMat);
    plinthRing.rotation.x = Math.PI / 2;
    plinthRing.position.y = 0.0;
    scene.add(plinthRing);

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const sharedTextures = {
      contactShadow: createContactShadowTexture(),
      paperBump: createPaperBumpTexture(),
      folioScreen: createFolioScreenTexture(maxAnisotropy),
      compassDial: createCompassDialTexture(maxAnisotropy),
    };

    const contactShadow = new THREE.Mesh(
      new THREE.CircleGeometry(1.18, 36),
      new THREE.MeshBasicMaterial({
        map: sharedTextures.contactShadow,
        transparent: true,
        depthWrite: false,
        opacity: 0.45,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.015;
    scene.add(contactShadow);

    const stagePivot = new THREE.Group();
    scene.add(stagePivot);

    const { models, materials } = buildStudioModels({ isSoftwareGl, maxAnisotropy, sharedTextures });
    Object.values(models).forEach((group) => {
      group.visible = false;
      stagePivot.add(group);
    });

    const controls = new OrbitControls(camera, renderer.domElement);
    renderer.domElement.style.touchAction = 'pan-y';
    controls.target.copy(defaultTarget);
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.minPolarAngle = Math.PI * 0.2;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.enableDamping = !isSoftwareGl && !prefersReducedMotion;
    controls.dampingFactor = 0.07;
    controls.autoRotate = false;

    const applyThemePalette = (dark) => {
      const bgHex = dark ? 0x222417 : 0xf3ecd9;
      scene.background = new THREE.Color(bgHex);
      scene.fog = new THREE.Fog(bgHex, 6.5, 15.5);
      plinthMat.color.setHex(dark ? 0x2c301c : 0xeae1c9);
      plinthRimMat.color.setHex(dark ? 0x7f8f46 : 0xc9a227);
      hemiLight.color.setHex(dark ? 0xcad6b8 : 0xe4edf8);
      hemiLight.groundColor.setHex(dark ? 0x3b4024 : 0x8f7d5b);
    };

    let activeKey = stateRef.current.mode === 'parcel' ? 'physical' : stateRef.current.activeType;
    const targetScale = new THREE.Vector3(1, 1, 1);
    const currentParcelScale = new THREE.Vector3(1, 1, 1);
    let currentPop = 1;
    let animatingCameraReset = false;
    let lastTimestamp = performance.now();

    let disposed = false;
    let frameId = 0;
    let timerId = 0;
    let renderBusy = false;
    let renderDirty = false;

    function afterDraw(cb) {
      if (disposed) return;
      const gl = renderer.getContext();
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            timerId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            timerId = window.setTimeout(cb, 80);
          }
        };
        timerId = window.setTimeout(poll, 5);
      } else {
        timerId = window.setTimeout(cb, 80);
      }
    }

    function applyActiveModelTransform() {
      const activeGroup = models[activeKey];
      if (!activeGroup) return;
      activeGroup.scale.setScalar(currentPop);
      if (activeKey === 'physical' && activeGroup.userData.parcelCore) {
        if (stateRef.current.mode === 'parcel') {
          activeGroup.userData.parcelCore.scale.copy(currentParcelScale);
        } else {
          activeGroup.userData.parcelCore.scale.set(1, 1, 1);
        }
      }
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        if (disposed) return;
        renderDirty = false;
        const dt = Math.min((now - lastTimestamp) / 1000, 0.05);
        lastTimestamp = now;

        let needsMoreFrames = false;

        if (!isSoftwareGl && !prefersReducedMotion) {
          if (Math.abs(1 - currentPop) > 0.002) {
            currentPop = THREE.MathUtils.damp(currentPop, 1, 10, dt);
            needsMoreFrames = true;
          } else {
            currentPop = 1;
          }

          if (stateRef.current.mode === 'parcel') {
            currentParcelScale.x = THREE.MathUtils.damp(currentParcelScale.x, targetScale.x, 9, dt);
            currentParcelScale.y = THREE.MathUtils.damp(currentParcelScale.y, targetScale.y, 9, dt);
            currentParcelScale.z = THREE.MathUtils.damp(currentParcelScale.z, targetScale.z, 9, dt);
            if (currentParcelScale.distanceToSquared(targetScale) > 0.0001) {
              needsMoreFrames = true;
            }
          }

          if (animatingCameraReset) {
            camera.position.x = THREE.MathUtils.damp(camera.position.x, defaultCamPos.x, 8, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, defaultCamPos.y, 8, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, defaultCamPos.z, 8, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, defaultTarget.x, 8, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, defaultTarget.y, 8, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, defaultTarget.z, 8, dt);
            if (camera.position.distanceToSquared(defaultCamPos) < 0.0004) {
              camera.position.copy(defaultCamPos);
              controls.target.copy(defaultTarget);
              animatingCameraReset = false;
            } else {
              needsMoreFrames = true;
            }
          }
        } else {
          currentPop = 1;
          currentParcelScale.copy(targetScale);
          if (animatingCameraReset) {
            camera.position.copy(defaultCamPos);
            controls.target.copy(defaultTarget);
            animatingCameraReset = false;
          }
        }

        applyActiveModelTransform();

        const controlsUpdated = controls.update();
        if (controlsUpdated && !isSoftwareGl && controls.enableDamping) {
          needsMoreFrames = true;
        }

        renderer.render(scene, camera);

        const done = () => {
          if (disposed) return;
          renderBusy = false;
          if (renderDirty || needsMoreFrames) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    const syncScene = (immediate = false) => {
      const { activeType: nextType, mode: nextMode, isDark: dark, dimensions: dims } = stateRef.current;
      applyThemePalette(dark);

      const resolvedKey = nextMode === 'parcel' ? 'physical' : normalizeStudioType(nextType);
      const changedType = resolvedKey !== activeKey;
      activeKey = resolvedKey;

      Object.entries(models).forEach(([key, group]) => {
        group.visible = key === activeKey;
      });

      if (nextMode === 'parcel') {
        const metrics = computeParcel3DMetrics(dims || {});
        targetScale.set(metrics.sx / 1.16, metrics.sy / 0.96, metrics.sz / 0.94);
      } else {
        targetScale.set(1, 1, 1);
      }

      if (changedType && !isSoftwareGl && !prefersReducedMotion && !immediate) {
        currentPop = 0.86;
      } else {
        currentPop = 1;
        currentParcelScale.copy(targetScale);
      }

      if (immediate || isSoftwareGl) {
        applyActiveModelTransform();
        controls.update();
        renderer.render(scene, camera);
      } else {
        requestRender();
      }
    };

    syncSceneRef.current = () => syncScene(false);
    resetViewRef.current = () => {
      animatingCameraReset = true;
      requestRender();
    };

    const onControlStart = () => {
      animatingCameraReset = false;
      renderer.domElement.style.cursor = 'grabbing';
    };
    const onControlEnd = () => {
      renderer.domElement.style.cursor = 'grab';
    };
    const onControlChange = () => {
      requestRender();
    };

    controls.addEventListener('start', onControlStart);
    controls.addEventListener('end', onControlEnd);
    controls.addEventListener('change', onControlChange);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Immediate first frame draw so canvas is populated right on mount
    syncScene(true);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.max(Math.floor(entry.contentRect.width), 160);
        const nextH = Math.max(Math.floor(entry.contentRect.height), 160);
        if (nextW === lastWidth && nextH === lastHeight) continue;
        lastWidth = nextW;
        lastHeight = nextH;
        camera.aspect = nextW / nextH;
        camera.updateProjectionMatrix();
        renderer.setSize(nextW, nextH);
        if (isSoftwareGl) syncScene(true);
        else requestRender();
      }
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(timerId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      Object.values(models).forEach((group) => {
        group.traverse((child) => {
          if (child.isMesh && child.geometry) child.geometry.dispose();
        });
      });
      materials.forEach((mat) => mat.dispose());
      plinthBase.geometry.dispose();
      plinthRing.geometry.dispose();
      contactShadow.geometry.dispose();
      contactShadow.material.dispose();
      plinthMat.dispose();
      plinthRimMat.dispose();
      Object.values(sharedTextures).forEach((tex) => tex.dispose());
      keyLight.shadow.dispose();
      envTarget.dispose();
      renderer.dispose();
    };
  }, [height]);

  const meta = STUDIO_LABELS[normalizedType] || STUDIO_LABELS.physical;

  return (
    <div
      data-testid="listing-studio-3d"
      data-active-type={mode === 'parcel' ? 'parcel' : normalizedType}
      className={`relative overflow-hidden rounded-xl border ${className}`}
      style={{
        borderColor: 'var(--sd-border)',
        background: 'var(--sd-bg-surface-2)',
      }}
    >
      {/* Isolated WebGL mount container — never shares DOM with overlays */}
      <div
        ref={mountRef}
        style={{ width: '100%', height: `${height}px` }}
      />

      {!webglReady && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center text-xs"
          style={{ color: 'var(--sd-text-secondary)' }}
        >
          <p className="sd-display text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
            {mode === 'parcel' ? 'Package Proportions' : meta.title}
          </p>
          <p className="mt-1">{mode === 'parcel' ? parcelMetrics?.dimensionLabel : meta.caption}</p>
        </div>
      )}

      {/* Minimal non-blurred HUD controls (strictly solid/rgba — zero backdrop-filter over WebGL) */}
      {webglReady && <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between gap-2">
        <div
          className="rounded-lg border px-2.5 py-1.5 text-[11px] leading-tight"
          style={{
            background: isDark ? 'rgba(26, 28, 17, 0.9)' : 'rgba(250, 247, 239, 0.92)',
            borderColor: 'var(--sd-border)',
            color: 'var(--sd-text-primary)',
          }}
        >
          <span className="block font-semibold">
            {mode === 'parcel' ? parcelMetrics?.dimensionLabel : meta.title}
          </span>
          <span className="block" style={{ color: 'var(--sd-text-secondary)' }}>
            {mode === 'parcel'
              ? parcelMetrics?.volumetricWeightKg
                ? `Vol. ${parcelMetrics.volumetricWeightKg} kg · Drag to inspect`
                : 'Drag to rotate 3D parcel'
              : `${meta.caption} · Drag to rotate`}
          </span>
        </div>

        <button
          type="button"
          onClick={() => resetViewRef.current()}
          aria-label="Reset 3D view"
          title="Reset 3D view"
          className="pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-lg border transition-colors"
          style={{
            background: isDark ? 'rgba(26, 28, 17, 0.9)' : 'rgba(250, 247, 239, 0.92)',
            borderColor: 'var(--sd-border-strong)',
            color: 'var(--sd-text-primary)',
          }}
        >
          <RotateCcw size={13} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>}
    </div>
  );
}
