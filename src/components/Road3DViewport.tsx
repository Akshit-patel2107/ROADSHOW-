import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  Conflict3DPoint,
  DigitalTwinTrajectoryPath,
  Road3DSceneSpec,
  RoadLayoutElement,
} from '../types/roadshadow';
import { CONFLICT_PRIORITY_META, type RoadUser3DActor } from '../engine/road3dScene';

export interface Road3DViewportProps {
  sceneSpec: Pick<
    Road3DSceneSpec,
    | 'topology'
    | 'orientationDeg'
    | 'laneCountPrimary'
    | 'laneCountCross'
    | 'sceneWidthM'
    | 'sceneLengthM'
    | 'hasSidewalks'
    | 'hasPedestrianCrossings'
    | 'elements'
  >;
  conflictPoints: Conflict3DPoint[];
  trajectories?: DigitalTwinTrajectoryPath[];
  activeActors?: RoadUser3DActor[];
  selectedEventId?: string | null;
  onSelectConflict?: (point: Conflict3DPoint) => void;
  showTrajectories?: boolean;
  showRoadUsers?: boolean;
  showHeatmap?: boolean;
  showLabels?: boolean;
  simplifiedMode?: boolean;
  cameraMode?: 'perspective' | 'top_down';
  resetSignal?: number;
  isSimulation?: boolean;
  heightClassName?: string;
}

interface ProjectedLabel {
  id: string;
  code: string;
  tierColor: string;
  x: number;
  y: number;
  selected: boolean;
}

function normToSceneXZ(
  nx: number,
  ny: number,
  widthM: number,
  lengthM: number
): [number, number] {
  return [(nx - 0.5) * widthM * 0.9, (ny - 0.5) * lengthM * 0.9];
}

function addRoadMarkings(
  group: THREE.Group,
  sceneSpec: Road3DViewportProps['sceneSpec'],
  simplifiedMode: boolean
) {
  const w = sceneSpec.sceneWidthM;
  const l = sceneSpec.sceneLengthM;
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: 0x344b45,
    roughness: 0.88,
    metalness: 0.05,
  });
  const basePlateMat = new THREE.MeshStandardMaterial({
    color: 0xedf4ec,
    roughness: 0.95,
  });

  // Ground terrain slab
  const terrainGeo = new THREE.BoxGeometry(w + 10, 0.3, l + 10);
  const terrain = new THREE.Mesh(terrainGeo, basePlateMat);
  terrain.position.y = -0.18;
  group.add(terrain);

  const primaryWidth = Math.max(6, Math.min(16, sceneSpec.laneCountPrimary * 3.4));
  const crossWidth =
    sceneSpec.topology === '2_way_corridor'
      ? 0
      : Math.max(5.5, Math.min(14, (sceneSpec.laneCountCross || 2) * 3.2));

  // Primary road ribbon (N-S)
  const nsRoad = new THREE.Mesh(new THREE.BoxGeometry(primaryWidth, 0.08, l), asphaltMat);
  nsRoad.position.y = 0.01;
  group.add(nsRoad);

  // Sidewalks along primary road
  if (sceneSpec.hasSidewalks && !simplifiedMode) {
    const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0xdcebdd, roughness: 0.85 });
    const curbOffset = primaryWidth / 2 + 1.1;
    [-curbOffset, curbOffset].forEach((cx) => {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.14, l), sidewalkMat);
      curb.position.set(cx, 0.04, 0);
      group.add(curb);
    });
  }

  // Cross road ribbon (E-W)
  if (sceneSpec.topology === '4_arm_intersection') {
    const ewRoad = new THREE.Mesh(new THREE.BoxGeometry(w, 0.082, crossWidth), asphaltMat);
    ewRoad.position.y = 0.012;
    group.add(ewRoad);
  } else if (sceneSpec.topology === '3_arm_t') {
    const eastLeg = new THREE.Mesh(new THREE.BoxGeometry(w / 2 + primaryWidth / 2, 0.082, crossWidth), asphaltMat);
    eastLeg.position.set(w / 4, 0.012, 0);
    group.add(eastLeg);
  } else if (sceneSpec.topology === 'merge_ramp') {
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(w * 0.52, 0.082, 4.4), asphaltMat);
    ramp.position.set(-w * 0.24, 0.012, l * 0.12);
    ramp.rotation.y = 0.42;
    group.add(ramp);
  }

  // Custom / detected layout elements (crosswalks, lane dividers, turning channelizers, speed tables)
  const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf7faf6 });
  const yellowMat = new THREE.MeshBasicMaterial({ color: 0xe9b94d });
  const dividerMat = new THREE.MeshStandardMaterial({ color: 0x398b78, roughness: 0.6 });
  const proposedDividerMat = new THREE.MeshStandardMaterial({ color: 0x1e6b58, roughness: 0.5 });
  const calmingMat = new THREE.MeshStandardMaterial({ color: 0xe9b94d, roughness: 0.7 });

  sceneSpec.elements.forEach((el: RoadLayoutElement) => {
    const [x1, z1] = normToSceneXZ(el.x1, el.y1, w, l);
    const [x2, z2] = normToSceneXZ(el.x2, el.y2, w, l);
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.max(0.5, Math.hypot(dx, dz));
    const angle = -Math.atan2(dz, dx);
    const mx = (x1 + x2) / 2;
    const mz = (z1 + z2) / 2;

    if (el.kind === 'crosswalk') {
      const bandWidth = Math.max(1.5, (el.widthNorm ?? 0.055) * l);
      const count = simplifiedMode ? 4 : 7;
      const cwGroup = new THREE.Group();
      cwGroup.position.set(mx, 0.06, mz);
      cwGroup.rotation.y = angle;
      for (let i = 0; i < count; i += 1) {
        const offset = -len / 2 + (len / Math.max(1, count)) * (i + 0.5);
        const zebra = new THREE.Mesh(
          new THREE.BoxGeometry(len / (count * 1.8), 0.02, bandWidth),
          el.isProposed ? proposedDividerMat : stripeMat
        );
        zebra.position.x = offset;
        cwGroup.add(zebra);
      }
      group.add(cwGroup);
    } else if (el.kind === 'lane_divider' || el.kind === 'turning_channelizer') {
      const height = el.kind === 'turning_channelizer' ? 0.24 : 0.3;
      const curb = new THREE.Mesh(
        new THREE.BoxGeometry(len, height, el.kind === 'turning_channelizer' ? 0.55 : 0.42),
        el.isProposed ? proposedDividerMat : dividerMat
      );
      curb.position.set(mx, height / 2 + 0.04, mz);
      curb.rotation.y = angle;
      group.add(curb);
    } else if (el.kind === 'speed_calming') {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(len, 0.14, 1.3), calmingMat);
      strip.position.set(mx, 0.08, mz);
      strip.rotation.y = angle;
      group.add(strip);
    } else {
      const lineMesh = new THREE.Mesh(
        new THREE.BoxGeometry(len, 0.02, el.kind === 'road_boundary' ? 0.24 : 0.14),
        el.kind === 'road_boundary' ? yellowMat : stripeMat
      );
      lineMesh.position.set(mx, 0.055, mz);
      lineMesh.rotation.y = angle;
      group.add(lineMesh);
    }
  });
}

function createVehicleGeometry(objectClass: string): {
  mesh: THREE.Mesh;
  color: number;
} {
  const cls = objectClass.toLowerCase();
  let dims: [number, number, number] = [1.45, 0.72, 2.7];
  let color = 0x52645c;

  if (cls === 'person') {
    dims = [0.46, 1.35, 0.46];
    color = 0x398b78;
  } else if (cls === 'motorcycle' || cls === 'scooter') {
    dims = [0.65, 0.85, 1.55];
    color = 0xd97868;
  } else if (cls === 'bicycle') {
    dims = [0.5, 0.8, 1.35];
    color = 0x398b78;
  } else if (cls === 'auto_rickshaw') {
    dims = [1.15, 1.25, 2.05];
    color = 0xe9b94d;
  } else if (cls === 'bus' || cls === 'truck') {
    dims = [1.95, 1.65, 4.8];
    color = 0x344b45;
  }

  const geo = new THREE.BoxGeometry(dims[0], dims[1], dims[2]);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.12 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = dims[1] / 2 + 0.06;
  return { mesh, color };
}

export const Road3DViewport: React.FC<Road3DViewportProps> = ({
  sceneSpec,
  conflictPoints,
  trajectories = [],
  activeActors = [],
  selectedEventId = null,
  onSelectConflict,
  showTrajectories = true,
  showRoadUsers = true,
  showHeatmap = true,
  showLabels = true,
  simplifiedMode = false,
  cameraMode = 'perspective',
  resetSignal = 0,
  isSimulation = false,
  heightClassName = 'h-[480px]',
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSelectRef = useRef(onSelectConflict);
  onSelectRef.current = onSelectConflict;

  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [projectedLabels, setProjectedLabels] = useState<ProjectedLabel[]>([]);

  // Mutable scene handle for imperative camera presets / label projection without full unmount
  const threeStateRef = useRef<{
    camera?: THREE.PerspectiveCamera;
    controls?: OrbitControls;
    renderer?: THREE.WebGLRenderer;
    worldGroup?: THREE.Group;
    markerMeshes: Array<{ mesh: THREE.Mesh; point: Conflict3DPoint }>;
  }>({ markerMeshes: [] });

  const orientationRad = useMemo(
    () => ((sceneSpec.orientationDeg || 0) * Math.PI) / 180,
    [sceneSpec.orientationDeg]
  );

  // Handle camera mode switches & resets cleanly
  useEffect(() => {
    const st = threeStateRef.current;
    if (!st.camera || !st.controls) return;
    if (cameraMode === 'top_down') {
      st.camera.position.set(0, Math.max(sceneSpec.sceneWidthM, sceneSpec.sceneLengthM) * 1.05, 0.01);
    } else {
      st.camera.position.set(
        sceneSpec.sceneWidthM * 0.56,
        Math.max(sceneSpec.sceneWidthM, sceneSpec.sceneLengthM) * 0.62,
        sceneSpec.sceneLengthM * 0.72
      );
    }
    st.controls.target.set(0, 0, 0);
    st.controls.update();
  }, [cameraMode, resetSignal, sceneSpec.sceneWidthM, sceneSpec.sceneLengthM]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !simplifiedMode,
        powerPreference: simplifiedMode ? 'low-power' : 'default',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    setWebglUnavailable(false);
    const width = Math.max(320, container.clientWidth);
    const height = Math.max(280, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, simplifiedMode ? 1 : 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0xf5f8f2, 1);

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf5f8f2);
    scene.fog = new THREE.Fog(0xf5f8f2, 55, 130);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 240);
    if (cameraMode === 'top_down') {
      camera.position.set(0, Math.max(sceneSpec.sceneWidthM, sceneSpec.sceneLengthM) * 1.05, 0.01);
    } else {
      camera.position.set(
        sceneSpec.sceneWidthM * 0.56,
        Math.max(sceneSpec.sceneWidthM, sceneSpec.sceneLengthM) * 0.62,
        sceneSpec.sceneLengthM * 0.72
      );
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2.06;
    controls.minDistance = 12;
    controls.maxDistance = 95;
    controls.target.set(0, 0, 0);
    controls.update();

    const ambient = new THREE.AmbientLight(0xffffff, 0.95);
    scene.add(ambient);
    const dirLight = new THREE.DirectionalLight(0xfffdf8, 0.85);
    dirLight.position.set(18, 34, 22);
    scene.add(dirLight);

    const gridHelper = new THREE.GridHelper(
      Math.max(sceneSpec.sceneWidthM, sceneSpec.sceneLengthM) + 12,
      20,
      0xb9d9cc,
      0xdcebdd
    );
    gridHelper.position.y = -0.02;
    scene.add(gridHelper);

    const worldGroup = new THREE.Group();
    worldGroup.rotation.y = orientationRad;
    scene.add(worldGroup);

    addRoadMarkings(worldGroup, sceneSpec, simplifiedMode);

    // Trajectory ribbons
    if (showTrajectories && trajectories.length > 0) {
      trajectories.forEach((traj) => {
        if (traj.pointsNorm.length < 2) return;
        const pts = traj.pointsNorm.map((p) => {
          const [x, z] = normToSceneXZ(p.x, p.y, sceneSpec.sceneWidthM, sceneSpec.sceneLengthM);
          return new THREE.Vector3(x, traj.isInvolvedInConflict ? 0.14 : 0.09, z);
        });
        const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
        const lineMat = new THREE.LineBasicMaterial({
          color: traj.isInvolvedInConflict
            ? isSimulation
              ? 0x398b78
              : 0xd97868
            : 0x52645c,
          transparent: true,
          opacity: traj.isInvolvedInConflict ? 0.9 : 0.45,
        });
        worldGroup.add(new THREE.Line(lineGeo, lineMat));
      });
    }

    // Heatmap intensity disks
    if (showHeatmap && conflictPoints.length > 0) {
      conflictPoints.forEach((pt) => {
        const radius = pt.priorityTier === 'high' ? 3.2 : pt.priorityTier === 'medium' ? 2.4 : 1.8;
        const hex = parseInt(CONFLICT_PRIORITY_META[pt.priorityTier].colorHex.slice(1), 16);
        const disk = new THREE.Mesh(
          new THREE.CircleGeometry(radius, simplifiedMode ? 12 : 24),
          new THREE.MeshBasicMaterial({
            color: hex,
            transparent: true,
            opacity: 0.22,
            side: THREE.DoubleSide,
          })
        );
        disk.rotation.x = -Math.PI / 2;
        disk.position.set(pt.position3D[0], 0.075, pt.position3D[2]);
        worldGroup.add(disk);
      });
    }

    // Conflict Fingerprint #CF-xxx Beacons
    const markerMeshes: Array<{ mesh: THREE.Mesh; point: Conflict3DPoint }> = [];
    conflictPoints.forEach((pt) => {
      const hex = parseInt(CONFLICT_PRIORITY_META[pt.priorityTier].colorHex.slice(1), 16);
      const isSelected = pt.eventId === selectedEventId;
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(isSelected ? 0.85 : 0.62, 16, 16),
        new THREE.MeshStandardMaterial({
          color: hex,
          emissive: isSelected ? hex : 0x000000,
          emissiveIntensity: isSelected ? 0.35 : 0,
          roughness: 0.35,
        })
      );
      sphere.position.set(pt.position3D[0], 1.15, pt.position3D[2]);
      worldGroup.add(sphere);
      markerMeshes.push({ mesh: sphere, point: pt });

      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.14, 1.0, 8),
        new THREE.MeshBasicMaterial({ color: hex })
      );
      stem.position.set(pt.position3D[0], 0.58, pt.position3D[2]);
      worldGroup.add(stem);

      if (isSelected) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.05, 1.35, 24),
          new THREE.MeshBasicMaterial({ color: hex, side: THREE.DoubleSide })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pt.position3D[0], 0.09, pt.position3D[2]);
        worldGroup.add(ring);
      }
    });

    // Live Synchronized Road Users
    if (showRoadUsers && activeActors.length > 0) {
      activeActors.forEach((actor) => {
        const { mesh } = createVehicleGeometry(actor.objectClass);
        mesh.position.x = actor.position3D[0];
        mesh.position.z = actor.position3D[2];
        mesh.rotation.y = actor.headingRad;
        worldGroup.add(mesh);
      });
    }

    threeStateRef.current = { camera, controls, renderer, worldGroup, markerMeshes };

    // Raycast click picker for #CF-xxx markers
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const handlePointerDown = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(
        markerMeshes.map((m) => m.mesh),
        false
      );
      if (hits.length > 0) {
        const match = markerMeshes.find((m) => m.mesh === hits[0].object);
        if (match && onSelectRef.current) {
          onSelectRef.current(match.point);
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);

    const handleResize = () => {
      if (!container) return;
      const w = Math.max(320, container.clientWidth);
      const h = Math.max(280, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    let frameTick = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);

      // Update projected HTML labels at ~15Hz when enabled
      frameTick += 1;
      if (showLabels && frameTick % 4 === 0) {
        const w = renderer.domElement.clientWidth;
        const h = renderer.domElement.clientHeight;
        const nextLabels: ProjectedLabel[] = [];
        for (const item of markerMeshes.slice(0, 18)) {
          const vec = new THREE.Vector3();
          item.mesh.getWorldPosition(vec);
          vec.y += 1.05;
          vec.project(camera);
          if (vec.z <= 1) {
            nextLabels.push({
              id: item.point.eventId,
              code: item.point.conflictCode,
              tierColor: CONFLICT_PRIORITY_META[item.point.priorityTier].colorHex,
              x: ((vec.x + 1) / 2) * w,
              y: ((-vec.y + 1) / 2) * h,
              selected: item.point.eventId === selectedEventId,
            });
          }
        }
        setProjectedLabels(nextLabels);
      } else if (!showLabels) {
        setProjectedLabels([]);
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      controls.dispose();
      renderer.dispose();
    };
  }, [
    sceneSpec,
    conflictPoints,
    trajectories,
    activeActors,
    selectedEventId,
    showTrajectories,
    showRoadUsers,
    showHeatmap,
    showLabels,
    simplifiedMode,
    orientationRad,
    isSimulation,
  ]);

  if (webglUnavailable) {
    // Graceful top-down fallback if browser lacks WebGL
    return (
      <div
        className={`relative w-full ${heightClassName} rounded-xl border border-[#DCEBDD] bg-[#F5F8F2] p-4 flex flex-col items-center justify-center`}
      >
        <p className="text-xs font-semibold text-[#344B45] mb-2">
          WebGL hardware context unavailable — Top-Down Road Plane Fallback
        </p>
        <svg viewBox="0 0 100 100" className="w-full h-full max-w-[440px] bg-[#EDF4EC] rounded-lg border border-[#B9D9CC]">
          <rect x="38" y="0" width="24" height="100" fill="#344B45" />
          {sceneSpec.topology !== '2_way_corridor' && (
            <rect x="0" y="38" width="100" height="24" fill="#344B45" />
          )}
          {conflictPoints.map((pt) => {
            const cx = pt.positionNorm[0] * 100;
            const cy = pt.positionNorm[1] * 100;
            const fill = CONFLICT_PRIORITY_META[pt.priorityTier].colorHex;
            return (
              <g
                key={pt.eventId}
                className="cursor-pointer"
                onClick={() => onSelectConflict && onSelectConflict(pt)}
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={pt.eventId === selectedEventId ? 3.5 : 2.3}
                  fill={fill}
                  stroke="#FFFFFF"
                  strokeWidth={0.7}
                />
              </g>
            );
          })}
        </svg>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full ${heightClassName} rounded-xl border border-[#DCEBDD] bg-[#F5F8F2] overflow-hidden`}
    >
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      {showLabels &&
        projectedLabels.map((lbl) => (
          <button
            key={lbl.id}
            type="button"
            onClick={() => {
              const found = conflictPoints.find((p) => p.eventId === lbl.id);
              if (found && onSelectConflict) onSelectConflict(found);
            }}
            style={{
              left: `${lbl.x}px`,
              top: `${lbl.y}px`,
              borderColor: lbl.tierColor,
              transform: 'translate(-50%, -100%)',
            }}
            className={`absolute px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold shadow-sm border transition-transform ${
              lbl.selected
                ? 'bg-[#344B45] text-white scale-110 z-20'
                : 'bg-white/95 text-[#344B45] hover:scale-105 z-10'
            }`}
          >
            {lbl.code}
          </button>
        ))}

      {/* Restrained Legend Bar */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2 bg-white/90 backdrop-blur-sm border border-[#DCEBDD] rounded-lg px-2.5 py-1.5 text-[11px] text-[#344B45] shadow-sm">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#C65346]" /> High Review
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#E9B94D]" /> Medium Review
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#398B78]" /> Informational
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#7C8B85]" /> Uncertain
        </span>
        <span className="text-[#52645C] font-mono border-l border-[#DCEBDD] pl-2">
          {isSimulation ? 'SIMULATED LAYOUT' : 'Drag rotate · Scroll zoom · Click #CF point'}
        </span>
      </div>
    </div>
  );
};
