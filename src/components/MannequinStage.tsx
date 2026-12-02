import { useEffect, useRef, useState } from "react";
import type {
  Box3,
  Group,
  PerspectiveCamera,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import type { Category } from "../lib/categories";
import type { Selection } from "../lib/fits";
import { imageUrl } from "../lib/supabase";
import BodyCustomizationPanel from "./BodyCustomizationPanel";

type ThreeModule = typeof import("three");

type StageInstance = {
  THREE: ThreeModule;
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  controls: OrbitControls;
  mannequin: Group;
  mannequinBase: Group;
  modelBounds: Box3;
  outfit: Group;
  outfitTextures: Texture[];
  outfitItems: { category: Category; texture: Texture; layer: number }[];
  environment: Texture;
  cameraGoal: Vector3 | null;
  bodyScaleStart: Vector3;
  bodyScaleGoal: Vector3 | null;
  bodyScaleStartedAt: number;
  popStartedAt: number;
  animationFrame: number;
  bodyTypeValue: number;
  bodySizeValue: number;
  baseMannequinScale: number;
};

type MannequinType = "female" | "male";

const categoryOrder: Category[] = ["hat", "tshirt", "sweater", "hoodie", "jacket", "short", "socks", "shoes"];
const normalizedModelHeight = 1.75;

function bodyScale(THREE: ThreeModule, bodyType: MannequinType) {
  return bodyType === "female"
    ? new THREE.Vector3(0.93, 1, 0.97)
    : new THREE.Vector3(1, 1, 1);
}

function computeBodyScale(THREE: ThreeModule, bodyType: MannequinType, bodyTypeValue: number, bodySizeValue: number) {
  const base = bodyScale(THREE, bodyType);
  const typeFactor = THREE.MathUtils.lerp(0.85, 1.15, bodyTypeValue / 100);
  const sizeFactor = bodySizeValue / 100;
  return new THREE.Vector3(base.x * typeFactor * sizeFactor, base.y * sizeFactor, base.z * typeFactor * sizeFactor);
}

function addTorsoShell(
  THREE: ThreeModule,
  parent: Group,
  material: import("three").Material,
  offset: number,
  bounds: Box3,
  bodyType: MannequinType,
) {
  const size = bounds.getSize(new THREE.Vector3());
  const radiusX = size.x * (bodyType === "female" ? 0.25 : 0.27) + offset;
  const radiusY = size.y * 0.16 + offset;
  const radiusZ = size.z * 0.46 + offset;
  const centerY = bounds.min.y + size.y * 0.68;
  const front = new THREE.SphereGeometry(1, 48, 32, 0, Math.PI, 0, Math.PI);
  const back = new THREE.SphereGeometry(1, 48, 32, Math.PI, Math.PI, 0, Math.PI);
  [front, back].forEach((geometry) => {
    const shell = new THREE.Mesh(geometry, material);
    shell.position.set(0, centerY, 0);
    shell.scale.set(radiusX, radiusY, radiusZ);
    parent.add(shell);
  });
}

function applyMannequinMaterial(THREE: ThreeModule, root: Group) {
  const material = new THREE.MeshPhysicalMaterial({
    color: "#F7F5F2",
    roughness: 0.22,
    metalness: 0.02,
    clearcoat: 0.35,
    clearcoatRoughness: 0.25,
  });
  const oldMaterials = new Set<import("three").Material>();
  root.traverse((child) => {
    const mesh = child as import("three").Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach((oldMaterial) => oldMaterials.add(oldMaterial));
    mesh.material = material;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
  oldMaterials.forEach((oldMaterial) => {
    Object.values(oldMaterial).forEach((value) => {
      if (value && typeof value === "object" && "isTexture" in value) (value as Texture).dispose();
    });
    oldMaterial.dispose();
  });
}

function addContactShadow(THREE: ThreeModule, parent: Group, bounds: Box3) {
  const size = bounds.getSize(new THREE.Vector3());
  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = 128;
  shadowCanvas.height = 128;
  const context = shadowCanvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 8, 64, 64, 62);
    gradient.addColorStop(0, "rgba(44, 37, 28, 0.24)");
    gradient.addColorStop(0.55, "rgba(44, 37, 28, 0.11)");
    gradient.addColorStop(1, "rgba(44, 37, 28, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.max(size.x * 1.35, 0.8), Math.max(size.z * 2.2, 0.65)),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, bounds.min.y + 0.004, 0);
  parent.add(shadow);
}

function normalizeMannequin(THREE: ThreeModule, source: Group, bodyType: MannequinType) {
  source.updateMatrixWorld(true);
  const sourceBounds = new THREE.Box3().setFromObject(source);
  const sourceSize = sourceBounds.getSize(new THREE.Vector3());
  if (!Number.isFinite(sourceSize.y) || sourceSize.y <= 0) {
    throw new Error("The mannequin model has no measurable height.");
  }

  const center = sourceBounds.getCenter(new THREE.Vector3());
  const centered = new THREE.Group();
  centered.position.set(-center.x, -sourceBounds.min.y, -center.z);
  centered.add(source);

  const normalized = new THREE.Group();
  normalized.scale.setScalar(normalizedModelHeight / sourceSize.y);
  normalized.add(centered);
  normalized.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(normalized);

  const mannequin = new THREE.Group();
  mannequin.scale.copy(bodyScale(THREE, bodyType));
  mannequin.add(normalized);
  addContactShadow(THREE, mannequin, bounds);
  return { mannequin, bounds };
}

function makeClothingMaterial(THREE: ThreeModule, texture: Texture) {
  texture.needsUpdate = true;
  return new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    alphaTest: 0.1,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
}

function addClothingEllipsoid(
  THREE: ThreeModule,
  parent: Group,
  material: import("three").Material,
  position: Vector3,
  scale: Vector3,
) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), material);
  mesh.position.copy(position);
  mesh.scale.copy(scale);
  parent.add(mesh);
}

function addClothingSleeve(
  THREE: ThreeModule,
  parent: Group,
  material: import("three").Material,
  start: Vector3,
  end: Vector3,
  startRadius: number,
  endRadius: number,
) {
  const direction = end.clone().sub(start);
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(startRadius, endRadius, direction.length(), 28, 1, true),
    material,
  );
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  parent.add(mesh);
}

function addClothing(
  THREE: ThreeModule,
  group: Group,
  category: Category,
  texture: Texture,
  layer: number,
  bounds: Box3,
  bodyType: MannequinType,
) {
  const material = makeClothingMaterial(THREE, texture);
  const size = bounds.getSize(new THREE.Vector3());
  const offset = size.y * (0.004 + layer * 0.006);
  const centerZ = bounds.getCenter(new THREE.Vector3()).z;
  const point = (fraction: number) => bounds.min.y + size.y * fraction;

  if (category === "hat") {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(1, 36, 24, 0, Math.PI * 2, 0, Math.PI / 2),
      material,
    );
    cap.position.set(0, point(0.965), centerZ);
    cap.scale.set(size.x * (bodyType === "female" ? 0.135 : 0.145) + offset, size.y * 0.045 + offset, size.z * 0.44 + offset);
    group.add(cap);
    const brim = new THREE.Mesh(new THREE.TorusGeometry(size.x * 0.13 + offset, size.y * 0.008, 8, 36), material);
    brim.rotation.x = Math.PI / 2;
    brim.position.set(0, point(0.94), centerZ + size.z * 0.035);
    group.add(brim);
    return;
  }

  if (category === "tshirt" || category === "sweater" || category === "hoodie" || category === "jacket") {
    addTorsoShell(THREE, group, material, offset, bounds, bodyType);
    const shoulderX = size.x * 0.23;
    const elbowX = size.x * 0.32;
    const wristX = size.x * 0.38;
    const armRadius = size.x * (bodyType === "female" ? 0.075 : 0.082) + offset;
    [-1, 1].forEach((side) => {
      const shoulder = new THREE.Vector3(side * shoulderX, point(0.8), centerZ);
      const elbow = new THREE.Vector3(side * elbowX, point(0.65), centerZ + size.z * 0.025);
      const wrist = new THREE.Vector3(side * wristX, point(0.49), centerZ + size.z * 0.04);
      addClothingSleeve(THREE, group, material, shoulder, elbow, armRadius, armRadius * 0.82);
      if (category !== "tshirt") {
        addClothingSleeve(THREE, group, material, elbow, wrist, armRadius * 0.82, armRadius * 0.58);
      }
    });
    return;
  }

  if (category === "short") {
    const front = new THREE.Mesh(
      new THREE.SphereGeometry(1, 40, 28, 0, Math.PI, 0, Math.PI),
      material,
    );
    const back = new THREE.Mesh(
      new THREE.SphereGeometry(1, 40, 28, Math.PI, Math.PI, 0, Math.PI),
      material,
    );
    const centerY = point(0.455);
    const radiusX = size.x * (bodyType === "female" ? 0.27 : 0.29) + offset;
    const radiusY = size.y * 0.095 + offset;
    const radiusZ = size.z * 0.48 + offset;
    [front, back].forEach((shell) => {
      shell.position.set(0, centerY, centerZ);
      shell.scale.set(radiusX, radiusY, radiusZ);
      group.add(shell);
    });
    [-1, 1].forEach((side) => {
      const centerX = side * size.x * 0.145;
      const top = new THREE.Vector3(centerX, point(0.45), centerZ);
      const hem = new THREE.Vector3(centerX, point(0.36), centerZ);
      addClothingSleeve(THREE, group, material, top, hem, size.x * 0.12 + offset, size.x * 0.105 + offset);
    });
    return;
  }

  if (category === "socks") {
    [-1, 1].forEach((side) => {
      const radius = Math.min(size.x * 0.105, size.z * 0.34) + offset;
      const mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius * 0.9, size.y * 0.13, 32, 1, true),
        material,
      );
      mesh.position.set(side * size.x * 0.15, point(0.115), centerZ);
      group.add(mesh);
    });
    return;
  }

  [-1, 1].forEach((side) => {
    addClothingEllipsoid(
      THREE,
      group,
      material,
      new THREE.Vector3(side * size.x * 0.16, point(0.03), centerZ + size.z * 0.13),
      new THREE.Vector3(size.x * 0.15 + offset, size.y * 0.035 + offset, size.z * 0.4 + offset),
    );
  });
}

function disposeObject(root: Group, disposeTextures = true) {
  const materials = new Set<import("three").Material>();
  const textures = new Set<Texture>();
  root.traverse((object) => {
    const mesh = object as import("three").Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const meshMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    meshMaterials.forEach((material) => {
      materials.add(material);
      if (disposeTextures) {
        Object.values(material).forEach((value) => {
          if (value && typeof value === "object" && "isTexture" in value) textures.add(value as Texture);
        });
      }
    });
  });
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => texture.dispose());
}

function rebuildOutfit(instance: StageInstance, bodyType: MannequinType) {
  instance.mannequin.remove(instance.outfit);
  disposeObject(instance.outfit, false);
  instance.outfit = new instance.THREE.Group();
  instance.mannequin.add(instance.outfit);
  instance.outfitItems.forEach(({ category, texture, layer }) => {
    addClothing(instance.THREE, instance.outfit, category, texture, layer, instance.modelBounds, bodyType);
  });
  instance.outfit.scale.setScalar(instance.outfitItems.length ? 0.94 : 1);
  instance.popStartedAt = instance.outfitItems.length ? performance.now() : 0;
}

export default function MannequinStage({
  selection,
  bodyType,
  bodyTypeValue = 50,
  bodySizeValue = 100,
  bodyPanelOpen = false,
  onBodyPanelToggle,
  onBodyTypeChange,
  onBodySizeChange,
  onBodyReset,
}: {
  selection: Selection;
  bodyType: MannequinType;
  bodyTypeValue?: number;
  bodySizeValue?: number;
  bodyPanelOpen?: boolean;
  onBodyPanelToggle?: () => void;
  onBodyTypeChange?: (value: number) => void;
  onBodySizeChange?: (value: number) => void;
  onBodyReset?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const instanceRef = useRef<StageInstance | null>(null);
  const bodyTypeRef = useRef(bodyType);
  const bodyTypeValueRef = useRef(bodyTypeValue);
  const bodySizeValueRef = useRef(bodySizeValue);
  const [ready, setReady] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [angle, setAngle] = useState(0);
  const [message, setMessage] = useState("");

  useEffect(() => {
    bodyTypeRef.current = bodyType;
  }, [bodyType]);

  useEffect(() => {
    bodyTypeValueRef.current = bodyTypeValue;
  }, [bodyTypeValue]);

  useEffect(() => {
    bodySizeValueRef.current = bodySizeValue;
  }, [bodySizeValue]);

  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let instance: StageInstance | null = null;
    let dracoLoader: DRACOLoader | null = null;

    async function initialize() {
      try {
        const [THREE, controlsModule, gltfModule, dracoModule, roomModule] = await Promise.all([
          import("three"),
          import("three/examples/jsm/controls/OrbitControls.js"),
          import("three/examples/jsm/loaders/GLTFLoader.js"),
          import("three/examples/jsm/loaders/DRACOLoader.js"),
          import("three/examples/jsm/environments/RoomEnvironment.js"),
        ]);
        if (cancelled || !hostRef.current || !canvasRef.current) return;

        dracoLoader = new dracoModule.DRACOLoader();
        dracoLoader.setDecoderPath(new URL(`${import.meta.env.BASE_URL}draco/`, window.location.origin).toString());
        const gltfLoader = new gltfModule.GLTFLoader();
        gltfLoader.setDRACOLoader(dracoLoader);
        const modelUrl = new URL(
          `${import.meta.env.BASE_URL}models/character_mannequin_male.glb`,
          window.location.origin,
        ).toString();
        const gltf = await gltfLoader.loadAsync(modelUrl);
        dracoLoader.dispose();
        dracoLoader = null;
        if (cancelled || !hostRef.current || !canvasRef.current) {
          disposeObject(gltf.scene);
          return;
        }

        const host = hostRef.current;
        const canvas = canvasRef.current;
        const width = Math.max(host.clientWidth, 1);
        const height = Math.max(host.clientHeight, 1);
        const scene = new THREE.Scene();
        scene.background = new THREE.Color("#F7F5F0");
        const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
        camera.position.set(0, 0.95, 3.6);
        const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(width, height, false);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.12;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;

        const controls = new controlsModule.OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.075;
        controls.enablePan = false;
        controls.minDistance = 2.2;
        controls.maxDistance = 7;
        controls.minPolarAngle = Math.PI * 0.22;
        controls.maxPolarAngle = Math.PI * 0.78;
        controls.target.set(0, normalizedModelHeight / 2, 0);
        controls.autoRotate = false;

        scene.add(new THREE.HemisphereLight("#fffaf2", "#867d70", 2.25));
        const keyLight = new THREE.DirectionalLight("#fff8ed", 3.1);
        keyLight.position.set(-3.2, 4.5, 3.5);
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 0.1;
        keyLight.shadow.camera.far = 8;
        keyLight.shadow.radius = 5;
        scene.add(keyLight);
        const fillLight = new THREE.DirectionalLight("#fffaf2", 1.5);
        fillLight.position.set(3, 2.5, 4);
        scene.add(fillLight);
        const rimLight = new THREE.DirectionalLight("#dce8f8", 2.2);
        rimLight.position.set(2.5, 3.5, -3);
        scene.add(rimLight);

        const pmrem = new THREE.PMREMGenerator(renderer);
        const room = new roomModule.RoomEnvironment();
        const environment = pmrem.fromScene(room).texture;
        scene.environment = environment;
        room.dispose();
        pmrem.dispose();

        applyMannequinMaterial(THREE, gltf.scene);
        const { mannequin, bounds } = normalizeMannequin(THREE, gltf.scene, bodyTypeRef.current);
        const mannequinBase = new THREE.Group();
        mannequinBase.add(mannequin);
        const outfit = new THREE.Group();
        mannequin.add(outfit);
        scene.add(mannequinBase);
        const initialScale = computeBodyScale(THREE, bodyTypeRef.current, bodyTypeValueRef.current, bodySizeValueRef.current);
        mannequinBase.scale.copy(initialScale);
        instance = {
          THREE,
          scene,
          camera,
          renderer,
          controls,
          mannequin,
          mannequinBase,
          modelBounds: bounds,
          outfit,
          outfitTextures: [],
          outfitItems: [],
          environment,
          cameraGoal: null,
          bodyScaleStart: mannequinBase.scale.clone(),
          bodyScaleGoal: null,
          bodyScaleStartedAt: 0,
          popStartedAt: 0,
          animationFrame: 0,
          bodyTypeValue: bodyTypeValueRef.current,
          bodySizeValue: bodySizeValueRef.current,
          baseMannequinScale: normalizedModelHeight / bounds.getSize(new THREE.Vector3()).y,
        };
        instanceRef.current = instance;

        let lastFrameTime = 0;
        const render = (time: number) => {
          if (!instance) return;
          const delta = lastFrameTime ? Math.min((time - lastFrameTime) / 1000, 0.05) : 0;
          lastFrameTime = time;
          if (instance.cameraGoal) {
            instance.camera.position.lerp(instance.cameraGoal, 0.12);
            if (instance.camera.position.distanceTo(instance.cameraGoal) < 0.015) {
              instance.camera.position.copy(instance.cameraGoal);
              instance.cameraGoal = null;
            }
          }
          if (instance.bodyScaleGoal) {
            const progress = Math.min((time - instance.bodyScaleStartedAt) / 260, 1);
            const eased = 1 - (1 - progress) ** 3;
            instance.mannequinBase.scale.lerpVectors(instance.bodyScaleStart, instance.bodyScaleGoal, eased);
            if (progress === 1) instance.bodyScaleGoal = null;
          }
          instance.controls.update(delta);
          if (instance.popStartedAt) {
            const progress = Math.min((time - instance.popStartedAt) / 260, 1);
            const pop = 1 + Math.sin(progress * Math.PI) * 0.035;
            instance.outfit.scale.setScalar(progress === 1 ? 1 : pop);
            if (progress === 1) instance.popStartedAt = 0;
          }
          instance.renderer.render(instance.scene, instance.camera);
          instance.animationFrame = requestAnimationFrame(render);
        };
        instance.animationFrame = requestAnimationFrame(render);

        resizeObserver = new ResizeObserver(() => {
          if (!instance || !hostRef.current) return;
          const nextWidth = Math.max(hostRef.current.clientWidth, 1);
          const nextHeight = Math.max(hostRef.current.clientHeight, 1);
          instance.camera.aspect = nextWidth / nextHeight;
          instance.camera.updateProjectionMatrix();
          instance.renderer.setSize(nextWidth, nextHeight, false);
        });
        resizeObserver.observe(host);
        setReady(true);
        setMessage("");
      } catch (error) {
        dracoLoader?.dispose();
        if (!cancelled) {
          const detail = error instanceof Error ? ` ${error.message}` : "";
          setMessage(`The mannequin model could not load.${detail}`);
        }
      }
    }

    void initialize();
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (!instance) return;
      cancelAnimationFrame(instance.animationFrame);
      instance.controls.dispose();
      disposeObject(instance.mannequin);
      instance.outfitTextures.forEach((texture) => texture.dispose());
      instance.scene.environment = null;
      instance.environment.dispose();
      instance.renderer.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = instanceRef.current;
    if (!ready || !instance) return;
    instance.bodyScaleStart.copy(instance.mannequinBase.scale);
    instance.bodyScaleGoal = computeBodyScale(instance.THREE, bodyType, bodyTypeValue, bodySizeValue);
    instance.bodyScaleStartedAt = performance.now();
    instance.bodyTypeValue = bodyTypeValue;
    instance.bodySizeValue = bodySizeValue;
    rebuildOutfit(instance, bodyType);
  }, [bodyType, bodyTypeValue, bodySizeValue, ready]);

  useEffect(() => {
    const instance = instanceRef.current;
    if (!ready || !instance) return;
    const activeInstance = instance;

    let cancelled = false;
    const outfit = new instance.THREE.Group();
    const previousOutfit = instance.outfit;
    instance.mannequin.remove(previousOutfit);
    disposeObject(previousOutfit);
    instance.outfitTextures.forEach((texture) => texture.dispose());
    instance.outfitTextures = [];
    instance.outfitItems = [];
    instance.outfit = outfit;
    instance.mannequin.add(outfit);
    instance.popStartedAt = 0;

    const entries = categoryOrder
      .filter((category) => selection[category])
      .map((category, index) => ({
        category,
        item: selection[category]!,
        layer: index,
      }));

    if (!entries.length) {
      setMessage("");
      return () => { cancelled = true; };
    }

    setMessage("Fitting your pieces…");
    const loader = new activeInstance.THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");

    async function fitPieces() {
      const results = await Promise.all(entries.map(async (entry) => {
        try {
          const texture = await loader.loadAsync(imageUrl(entry.item.image_path));
          texture.colorSpace = activeInstance.THREE.SRGBColorSpace;
          texture.anisotropy = activeInstance.renderer.capabilities.getMaxAnisotropy();
          return { ...entry, texture };
        } catch {
          return { ...entry, error: true as const };
        }
      }));

      if (cancelled || instanceRef.current !== activeInstance) {
        results.forEach((result) => {
          if ("texture" in result) result.texture.dispose();
        });
        return;
      }

      const failures = results.filter((result) => "error" in result);
      activeInstance.outfitItems = results.flatMap((result) =>
        "texture" in result
          ? [{ category: result.category, texture: result.texture, layer: result.layer }]
          : [],
      );
      results.forEach((result) => {
        if (!("texture" in result)) return;
        activeInstance.outfitTextures.push(result.texture);
        addClothing(
          activeInstance.THREE,
          outfit,
          result.category,
          result.texture,
          result.layer,
          activeInstance.modelBounds,
          bodyTypeRef.current,
        );
      });

      if (failures.length) {
        setMessage(`Could not load ${failures.map((entry) => entry.item.label).join(", ")} into the 3D view.`);
      } else {
        setMessage("");
      }
      outfit.scale.setScalar(0.94);
      activeInstance.popStartedAt = performance.now();
    }

    void fitPieces();
    return () => {
      cancelled = true;
    };
  }, [ready, selection]);

  function setCameraAngle(radians: number) {
    const instance = instanceRef.current;
    if (!instance) return;
    const target = instance.controls.target;
    const offset = instance.camera.position.clone().sub(target);
    const radius = Math.max(Math.hypot(offset.x, offset.z), 3.6);
    instance.cameraGoal = new instance.THREE.Vector3(
      target.x + Math.sin(radians) * radius,
      target.y + 0.12,
      target.z + Math.cos(radians) * radius,
    );
    instance.controls.autoRotate = false;
    setAutoRotate(false);
    setAngle(radians);
  }

  function toggleAutoRotate() {
    const next = !autoRotate;
    setAutoRotate(next);
    if (instanceRef.current) instanceRef.current.controls.autoRotate = next;
  }

  function resetView() {
    const instance = instanceRef.current;
    if (!instance) return;
    instance.controls.autoRotate = false;
    instance.controls.target.set(0, normalizedModelHeight / 2, 0);
    instance.cameraGoal = new instance.THREE.Vector3(0, 0.95, 3.6);
    setAutoRotate(false);
    setAngle(0);
  }

  return (
    <div className="mannequin-stage" ref={hostRef}>
      <canvas ref={canvasRef} className="mannequin-canvas" aria-label="Rotatable 3D mannequin wearing your selected outfit" />
      <span className="mannequin-hint">DRAG TO ROTATE · SCROLL TO ZOOM</span>
      {message && <div className="mannequin-message" role="status">{message}</div>}
      <BodyCustomizationPanel
        bodyTypeValue={bodyTypeValue}
        bodySizeValue={bodySizeValue}
        onBodyTypeChange={onBodyTypeChange!}
        onBodySizeChange={onBodySizeChange!}
        onReset={onBodyReset!}
        isOpen={bodyPanelOpen}
        onToggle={onBodyPanelToggle!}
      />
      <div className="mannequin-toolbar" aria-label="3D camera controls">
        <div className="angle-presets" aria-label="Camera angle">
          {[
            ["Front", 0],
            ["3/4 Angle", Math.PI / 4],
            ["Side", Math.PI / 2],
            ["Back", Math.PI],
          ].map(([label, radians]) => (
            <button
              key={label}
              className={angle === radians ? "active" : ""}
              onClick={() => setCameraAngle(Number(radians))}
              aria-pressed={angle === radians}
            >
              {label}
            </button>
          ))}
        </div>
        <button className={`auto-rotate ${autoRotate ? "active" : ""}`} onClick={toggleAutoRotate} aria-pressed={autoRotate}>
          Auto-Rotate
        </button>
        <button className="reset-view" onClick={resetView} aria-label="Reset camera view" title="Reset view">↺</button>
      </div>
    </div>
  );
}
