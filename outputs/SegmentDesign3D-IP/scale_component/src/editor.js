import * as THREE from "three";
import { createTurntableControls } from "./turntable_controls.js";
import { Streamlit } from "streamlit-component-lib";
import { createIcons, RotateCcw, Focus } from "lucide";
import { solveTranslations, transformedAnchor } from "./connection_solver.js";
import { normalizeEditorArgs } from "./editor_args.js";
import { affineTransforms, sampledAnchor, writeBlendedPositions } from "./boundary_blending.js";
import { applyDisplayOrientation, CAMERA_EYE, DISPLAY_UP, sourceToDisplay } from "./orientation.js";
import { localOffset, setLocalOffset } from "./translation_frames.js";
import { highlightPositions } from "./overlap_highlights.js";
import { bindZeroDetent } from "./zero_detent.js";
import { evaluateConnections } from "./connection_constraints.js";
import { PARAMETERS, applyParameterVisibility } from "./edit_controls.js";
import { setLanguage, translate, localizedText, localizedAttribute, localizeDocument } from './i18n.js';

const viewport = document.getElementById("viewport");
const sliderList = document.getElementById("sliders");
const errorBox = document.getElementById("error");
const MIN = 0.5;
const MAX = 1.5;
const SCALE_STEP = 0.001;
let sourceKey = null;
let sequence = 0;
let scales = {};
let offsets = {};
let movement = { limit: 1, step: 0.001 };
let movementFrames = {};
let movementKey = null;
let movementAxes = new Map();
let showMovementAxes = false;
let overlapFaces = {};
let overlapMeshes = new Map();
let showOverlaps = false;
let overlapStatus = "";
let pendingOverlaps = false;
let dragging = false;
let dirty = true;
let cameraRadius = 0;
let sceneCenter = new THREE.Vector3();
let meshes = new Map();
let widgets = new Map();
let editControls = null;
let controlsKey = null;
let grid = null;
let partData = [];
let layout = { connections: [], attachments: [] };
let layoutKey = null;
let blending = { parts: {}, anchors: {} };
let blendingKey = null;
let boundaryMotion = {parts: {}, anchors: {}};
let motionKey = null;
let solidConnections = null;
let solidSourceKey = null;
let connectionMeshes = new Map();
let connectionStatus = document.getElementById("connection-status");
let viewUpDir = null;
let following = false;
let showAnchors = false;
let anchorGeometry = null;
let anchorPoints = null;
let anchorLines = null;
let sceneExtent = 1;
let renderer, scene, camera, orbit, group, displayRoot;

createIcons({ icons: { RotateCcw, Focus } });

function showError(error) {
  console.error("Part editor render failed", error);
  errorBox.hidden = false;
  localizedText(errorBox, `3D表示を開始できません：${error.message || error}`);
  Streamlit.setFrameHeight(document.getElementById("workspace").offsetHeight + 4);
}

try {
  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0xf8fafb);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  viewport.appendChild(renderer.domElement);
  localizedAttribute(renderer.domElement, 'aria-label', "パーツ編集の3D表示");
  renderer.domElement.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    showError(new Error("WebGLの接続が失われました。画面を再読み込みしてください。"));
  });
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(38, 1, 0.001, 10000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xc4d0d6, 2.3));
  for (const [position, intensity] of [[[3, -4, 5], 2.8], [[-4, 2, 1], 1.2]]) {
    const light = new THREE.DirectionalLight(0xffffff, intensity);
    light.position.set(...position);
    scene.add(light);
  }
  group = new THREE.Group();
  displayRoot = new THREE.Group();
  displayRoot.add(group);
  scene.add(displayRoot);
  camera.position.set(3, -4, 3);
} catch (error) {
  showError(error);
}

function fitView() {
  if (!renderer || !orbit || !meshes.size) return;
  group.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(group);
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-8);
  const direction = camera.position.clone().sub(orbit.target).normalize();
  if (!direction.lengthSq()) direction.set(1, -1, 0.8).normalize();
  const halfFov = Math.min(camera.fov * Math.PI / 360, Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect));
  const distance = radius / Math.sin(halfFov) * 1.25;
  camera.position.copy(center).addScaledVector(direction, distance);
  camera.near = radius / 1000;
  camera.far = radius * 1000;
  camera.updateProjectionMatrix();
  orbit.target.copy(center);
  orbit.minDistance = radius / 20;
  orbit.maxDistance = radius * 100;
  orbit.update();
  cameraRadius = radius;
  dirty = true;
}

function keepInFrame() {
  if (!renderer || !orbit || !meshes.size) return;
  group.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(group);
  const radius = bounds.getSize(new THREE.Vector3()).length() / 2;
  if (radius + bounds.getCenter(new THREE.Vector3()).distanceTo(orbit.target) > cameraRadius * 1.25) fitView();
}

function connectionArgs() {
  return { source_key: sourceKey, parts: partData, scales, offsets, follow: following, layout, blending,
    boundary_motion: boundaryMotion, solid_connections: solidSourceKey === sourceKey ? solidConnections : null };
}

function clearConnectionMeshes() {
  for (const mesh of connectionMeshes.values()) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  connectionMeshes.clear();
}

function updateConnectionPreview(result) {
  if (!result.enabled) {
    clearConnectionMeshes();
    if (connectionStatus) { connectionStatus.hidden = true; connectionStatus.textContent = ""; }
    return;
  }
  if (!connectionStatus) {
    connectionStatus = document.createElement("p");
    connectionStatus.id = "connection-status";
    connectionStatus.className = "empty-label";
    connectionStatus.setAttribute("role", "status");
    sliderList.parentElement.insertBefore(connectionStatus, sliderList);
  }
  connectionStatus.hidden = false;
  localizedText(connectionStatus, result.valid
    ? "閉鎖したパーツを移動中です。移動後に③「接続部を延長する」を押してください。"
    : "閉鎖結果の表示データを確認してください。移動操作は続けられます。");
  const visible = new Set();
  if (group) for (const part of partData) {
    const id = String(part.part_id), derived = result.preview.parts[id];
    if (!derived?.faces.length) continue;
    visible.add(id);
    let mesh = connectionMeshes.get(id);
    if (!mesh) {
      mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({
        color: part.color, metalness: .02, roughness: .8, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }));
      mesh.name = translate(`${part.name} 接続面`);
      group.add(mesh);
      connectionMeshes.set(id, mesh);
    }
    if (mesh.geometry.getAttribute("position")?.count !== derived.vertices.length) {
      mesh.geometry.dispose();
      mesh.geometry = new THREE.BufferGeometry();
      mesh.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(derived.vertices.length * 3), 3));
    }
    const position = mesh.geometry.getAttribute("position");
    derived.vertices.forEach((point, index) => position.setXYZ(index,
      point[0] - part.center[0], point[1] - part.center[1], point[2] - part.center[2]));
    position.needsUpdate = true;
    mesh.geometry.setIndex(derived.faces);
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
    mesh.position.set(...part.center).sub(sceneCenter);
  }
  for (const [id, mesh] of connectionMeshes) if (!visible.has(id)) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
    connectionMeshes.delete(id);
  }
}

function updatePreview() {
  const automatic = solveTranslations(partData, scales, following ? layout : []);
  const translations = Object.fromEntries(partData.map(part => {
    const id = String(part.part_id);
    return [id, automatic[id].map((value, axis) => value + offsets[id][axis])];
  }));
  const transforms = affineTransforms(partData, scales, automatic);
  const byId = new Map(partData.map(part => [part.part_id, part]));
  for (const part of partData) {
    const arrows = movementAxes.get(String(part.part_id));
    if (!arrows) continue;
    arrows.position.set(...part.center).add(new THREE.Vector3(...translations[String(part.part_id)])).sub(sceneCenter);
    arrows.visible = showMovementAxes;
  }
  for (const part of partData) {
    const mesh = meshes.get(String(part.part_id));
    if (!mesh) continue;
    const id = String(part.part_id), spec = blending.parts[id], motion = boundaryMotion.parts[id];
    if (spec || motion) {
      const positions = mesh.geometry.getAttribute("position");
      writeBlendedPositions(part, transforms, spec ?? {influences: []}, positions.array, offsets[id], motion, offsets);
      positions.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
      mesh.scale.setScalar(1);
      mesh.position.set(...part.center).sub(sceneCenter);
      if (motion && movementAxes.has(id)) {
        mesh.geometry.boundingBox.getCenter(movementAxes.get(id).position).add(mesh.position);
      }
    } else {
      mesh.scale.setScalar(scales[id]);
      mesh.position.set(...part.center).add(new THREE.Vector3(...translations[id])).sub(sceneCenter);
    }
  }
  if (anchorGeometry) {
    const positions = anchorGeometry.getAttribute("position");
    const colors = anchorGeometry.getAttribute("color");
    for (const [index, connection] of layout.connections.entries()) {
      const samples = boundaryMotion.anchors[String(connection.connection_id)] ?? blending.anchors[String(connection.connection_id)];
      const ends = samples
        ? samples.map(sample => sampledAnchor(sample, byId, transforms, blending, offsets, boundaryMotion))
        : [connection.part_a, connection.part_b].map(id => transformedAnchor(byId.get(id), scales[String(id)], connection.anchor, translations[String(id)]));
      const distance = new THREE.Vector3(...ends[0]).distanceTo(new THREE.Vector3(...ends[1]));
      const color = new THREE.Color(distance <= sceneExtent * 1e-7 ? 0x087863 : 0xdb6032);
      for (let side = 0; side < 2; side += 1) {
        const point = new THREE.Vector3(...ends[side]).sub(sceneCenter);
        positions.setXYZ(index * 2 + side, point.x, point.y, point.z);
        colors.setXYZ(index * 2 + side, color.r, color.g, color.b);
      }
    }
    positions.needsUpdate = true;
    colors.needsUpdate = true;
    anchorGeometry.computeBoundingSphere();
    anchorPoints.visible = showAnchors;
    anchorLines.visible = showAnchors;
  }
  updateConnectionPreview(evaluateConnections(connectionArgs()));
  updateOverlapHighlights();
  dirty = true;
  keepInFrame();
}

function updateOverlapHighlights() {
  for (const part of partData) {
    const id = String(part.part_id), mesh = meshes.get(id), ids = overlapFaces[id] ?? [];
    if (!mesh) continue;
    let overlay = overlapMeshes.get(id);
    if (!ids.length) {
      if (overlay) {
        overlay.removeFromParent();
        overlay.geometry.dispose();
        overlay.material.dispose();
        overlapMeshes.delete(id);
      }
      continue;
    }
    if (!overlay) {
      overlay = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
        color: 0xe12b35, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }));
      overlay.renderOrder = 10;
      mesh.add(overlay);
      overlapMeshes.set(id, overlay);
    }
    if (overlay.geometry.getAttribute("position")?.count !== ids.length * 3) {
      overlay.geometry.dispose();
      overlay.geometry = new THREE.BufferGeometry();
      overlay.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ids.length * 9), 3));
    }
    const position = overlay.geometry.getAttribute("position");
    highlightPositions(mesh.geometry.getAttribute("position").array, part.faces, ids, position.array);
    position.needsUpdate = true;
    overlay.geometry.computeBoundingBox();
    overlay.geometry.computeBoundingSphere();
    overlay.visible = showOverlaps && !pendingOverlaps;
  }
  const status = document.getElementById("overlap-status");
  localizedText(status, showOverlaps && pendingOverlaps ? "操作終了後に重なり表示を更新します" : overlapStatus);
}

function updateScale(partId, value, redraw = true) {
  const id = String(partId);
  scales[id] = value;
  const widget = widgets.get(id);
  if (widget) {
    if (!redraw) {
      // Keep existing edits visible when they exceed the narrower default range.
      widget.input.min = String(Math.min(MIN, Math.floor(value / SCALE_STEP) * SCALE_STEP));
      widget.input.max = String(Math.max(MAX, Math.ceil(value / SCALE_STEP) * SCALE_STEP));
      widget.scaleEndpoints[0].textContent = Number(widget.input.min).toFixed(3);
      widget.scaleEndpoints[1].textContent = Number(widget.input.max).toFixed(3);
    }
    widget.input.value = String(value);
    widget.output.value = `${value.toFixed(3)}×`;
  }
  if (redraw) {
    pendingOverlaps = true;
    updatePreview();
  }
}

function formatOffset(value) {
  // Oblique-frame projections can leave roundoff far below one slider step.
  if (Math.abs(value) < movement.step * 1e-7) return "0";
  return `${value > 0 ? "+" : ""}${Number(value.toPrecision(6))}`;
}

function updateOffset(partId, axis, value, redraw = true) {
  const id = String(partId);
  const requested = { ...offsets, [id]: setLocalOffset(offsets[id], axis, value, movementFrames[id]) };
  offsets[id] = requested[id];
  refreshOffsetControls(id);
  if (redraw) {
    pendingOverlaps = true;
    updatePreview();
  }
}

function refreshOffsetControls(id) {
  const widget = widgets.get(id);
  if (widget) {
    const coordinates = localOffset(offsets[id], movementFrames[id]);
    for (let axis = 0; axis < 3; axis += 1) {
      const value = coordinates[axis];
      const limit = Math.max(movement.limit, Math.ceil(Math.abs(value) / movement.step) * movement.step);
      widget.moveInputs[axis].min = String(-limit);
      widget.moveInputs[axis].max = String(limit);
      widget.moveInputs[axis].value = String(value);
      widget.moveOutputs[axis].value = formatOffset(value);
    }
  }
}

function commit(reset = false) {
  if (!sourceKey) return;
  dragging = false;
  sequence += 1;
  Streamlit.setComponentValue({ source_key: sourceKey, sequence, scales: { ...scales },
    reset: reset === true,
    offsets: Object.fromEntries(Object.entries(offsets).map(([id, value]) => [id, [...value]])) });
}

function rebuild(args) {
  sourceKey = args.source_key;
  sequence = Number(args.sequence) || 0;
  editControls = args.edit_controls;
  controlsKey = args.controls_key;
  scales = { ...args.scales };
  offsets = Object.fromEntries(args.parts.map(part => [String(part.part_id), [...(args.offsets?.[String(part.part_id)] ?? [0, 0, 0])]]));
  movement = args.movement;
  movementFrames = args.movement_frames;
  movementKey = args.movement_key;
  showMovementAxes = args.show_movement_axes;
  overlapFaces = args.overlap_faces;
  showOverlaps = args.show_overlaps;
  overlapStatus = args.overlap_status;
  pendingOverlaps = false;
  partData = args.parts;
  layout = args.layout;
  layoutKey = args.layout_key;
  blending = args.blending;
  blendingKey = args.blending_key;
  boundaryMotion = args.boundary_motion;
  motionKey = args.motion_key;
  solidConnections = args.solid_connections;
  solidSourceKey = args.source_key;
  viewUpDir = args.up_dir;
  following = args.follow;
  showAnchors = args.show_anchors;
  widgets.clear();
  sliderList.replaceChildren();
  clearConnectionMeshes();
  for (const overlay of overlapMeshes.values()) {
    overlay.removeFromParent();
    overlay.geometry.dispose();
    overlay.material.dispose();
  }
  overlapMeshes.clear();
  for (const mesh of meshes.values()) {
    group?.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  meshes.clear();
  for (const arrows of movementAxes.values()) {
    displayRoot.remove(arrows);
    for (const arrow of arrows.children) {
      arrow.line.material.dispose();
      arrow.cone.material.dispose();
    }
  }
  movementAxes.clear();
  if (anchorGeometry) {
    displayRoot.remove(anchorPoints, anchorLines);
    anchorGeometry.dispose();
    anchorPoints.material.dispose();
    anchorLines.material.dispose();
    anchorGeometry = anchorPoints = anchorLines = null;
  }
  if (grid) {
    scene.remove(grid);
    grid.geometry.dispose();
    grid.material.dispose();
    grid = null;
  }
  const bounds = new THREE.Box3();
  for (const part of args.parts) {
    for (const point of part.vertices) bounds.expandByPoint(new THREE.Vector3(...point));
  }
  sceneCenter = bounds.getCenter(new THREE.Vector3());
  const rotation = sourceToDisplay(args.up_dir);
  const up = new THREE.Vector3(...DISPLAY_UP);
  if (displayRoot) applyDisplayOrientation(displayRoot, args.up_dir);
  if (camera) {
    camera.up.copy(up);
    camera.position.set(...CAMERA_EYE);
    orbit?.dispose();
    orbit = createTurntableControls(camera, renderer.domElement, up);
    orbit.addEventListener("change", () => { dirty = true; });
  }
  for (const part of args.parts) {
    const id = String(part.part_id);
    const empty = !part.faces.length;
    const row = document.createElement("div");
    row.className = empty ? "part empty" : "part";
    row.dataset.partId = id;
    const heading = document.createElement("div");
    heading.className = "part-heading";
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.backgroundColor = part.color;
    const label = document.createElement("label");
    label.className = "part-name";
    localizedText(label, part.name);
    label.htmlFor = `scale-${id}`;
    const output = document.createElement("output");
    output.htmlFor = `scale-${id}`;
    const input = document.createElement("input");
    input.type = "range";
    input.id = `scale-${id}`;
    input.min = String(MIN);
    input.max = String(MAX);
    input.step = String(SCALE_STEP);
    input.value = String(scales[id] ?? 1);
    input.disabled = empty;
    localizedAttribute(input, 'aria-label', part.name);
    input.addEventListener("pointerdown", () => { dragging = true; });
    input.addEventListener("input", () => updateScale(id, Number(input.value)));
    input.addEventListener("change", commit);
    input.addEventListener("pointercancel", () => { dragging = false; });
    heading.append(swatch, label, output);
    row.append(heading, input);
    if (empty) {
      const note = document.createElement("div");
      note.className = "empty-label";
      localizedText(note, "面なし");
      row.appendChild(note);
    }
    const endpoints = document.createElement("div");
    endpoints.className = "endpoints";
    const scaleEndpoints = [];
    for (const value of [MIN, MAX]) {
      const span = document.createElement("span");
      span.textContent = value.toFixed(3);
      endpoints.appendChild(span);
      scaleEndpoints.push(span);
    }
    row.appendChild(endpoints);
    const motionLabel = document.createElement("div");
    motionLabel.className = "empty-label";
    localizedText(motionLabel, boundaryMotion.parts[id]
      ? `断面固定移動（遷移 ${Math.round(boundaryMotion.parts[id].ratio * 100)}%）` : "全体移動");
    row.appendChild(motionLabel);
    const moveInputs = [], moveOutputs = [], moveDetents = [], moveControls = [];
    for (const [axis, name] of ["X", "Y", "Z"].entries()) {
      const labelName = movementFrames[id].labels[axis];
      const control = document.createElement("div");
      control.className = "translation";
      control.dataset.axis = name;
      const moveHeading = document.createElement("div");
      moveHeading.className = "translation-heading";
      const moveLabel = document.createElement("label");
      localizedText(moveLabel, `${labelName} 移動`);
      moveLabel.htmlFor = `move-${id}-${name}`;
      const moveOutput = document.createElement("output");
      moveOutput.htmlFor = moveLabel.htmlFor;
      const moveInput = document.createElement("input");
      moveInput.type = "range";
      moveInput.id = moveLabel.htmlFor;
      moveInput.min = String(-movement.limit);
      moveInput.max = String(movement.limit);
      moveInput.step = String(movement.step);
      moveInput.disabled = empty;
      localizedAttribute(moveInput, 'aria-label', `${part.name} ${labelName}移動`);
      localizedAttribute(moveInput, 'title', "0付近で吸着します。矢印キーで細かく調整できます。");
      moveDetents.push(bindZeroDetent(moveInput, value => updateOffset(id, axis, value), () => { dragging = true; }));
      moveInput.addEventListener("change", commit);
      moveHeading.append(moveLabel, moveOutput);
      control.append(moveHeading, moveInput);
      row.appendChild(control);
      moveControls.push(control);
      moveInputs.push(moveInput);
      moveOutputs.push(moveOutput);
    }
    sliderList.appendChild(row);
    const widget = { row, input, output, endpoints, motionLabel, empty, scaleEndpoints, moveControls, moveInputs, moveOutputs, moveDetents };
    applyParameterVisibility(widget, editControls.parts[id]);
    widgets.set(id, widget);
    if (!empty && renderer) {
      const center = new THREE.Vector3(...part.center);
      const positions = new Float32Array(part.vertices.length * 3);
      part.vertices.forEach((point, index) => {
        positions[index * 3] = point[0] - center.x;
        positions[index * 3 + 1] = point[1] - center.y;
        positions[index * 3 + 2] = point[2] - center.z;
      });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setIndex(part.faces);
      geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({ color: part.color, metalness: 0.02, roughness: 0.8, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = part.name;
      mesh.position.copy(center).sub(sceneCenter);
      mesh.userData.partId = part.part_id;
      group.add(mesh);
      meshes.set(id, mesh);
      const arrows = new THREE.Group();
      const partBounds = new THREE.Box3().setFromPoints(part.vertices.map(point => new THREE.Vector3(...point)));
      const arrowLength = Math.max(partBounds.getSize(new THREE.Vector3()).length() * .25, movement.limit * .02);
      movementFrames[id].basis.forEach((axis, index) => {
        const arrow = new THREE.ArrowHelper(new THREE.Vector3(...axis), new THREE.Vector3(), arrowLength, [0xb34848, 0x287b52, 0x356db0][index]);
        for (const item of [arrow.line, arrow.cone]) {
          item.material.depthTest = false;
          item.material.depthWrite = false;
          item.renderOrder = 30;
        }
        arrows.add(arrow);
      });
      displayRoot.add(arrows);
      movementAxes.set(id, arrows);
    }
    updateScale(id, Number(scales[id] ?? 1), false);
    refreshOffsetControls(id);
  }
  document.getElementById('zero-snap-hint').hidden = !Object.values(editControls.parts)
    .some(spec => spec.parameters.some(p => p !== 'uniform_scale'));
  if (renderer) {
    const extent = Math.max(bounds.getSize(new THREE.Vector3()).length(), 1e-8);
    sceneExtent = extent;
    if (layout.connections.length) {
      anchorGeometry = new THREE.BufferGeometry();
      anchorGeometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(layout.connections.length * 6), 3));
      anchorGeometry.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(layout.connections.length * 6), 3));
      anchorPoints = new THREE.Points(anchorGeometry, new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, depthTest: false, depthWrite: false }));
      anchorLines = new THREE.LineSegments(anchorGeometry, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false }));
      anchorPoints.renderOrder = 21;
      anchorLines.renderOrder = 20;
      displayRoot.add(anchorPoints, anchorLines);
    }
    grid = new THREE.GridHelper(extent * 1.6, 12, 0xc5d3d8, 0xe4e9ec);
    grid.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    let minimum = Infinity;
    for (const part of args.parts) {
      for (const point of part.vertices) minimum = Math.min(minimum, new THREE.Vector3(...point).sub(sceneCenter).applyMatrix4(rotation).z);
    }
    grid.position.copy(up).multiplyScalar(minimum - extent * 0.015);
    scene.add(grid);
    updatePreview();
    resize();
    fitView();
  }
}

function resize() {
  if (renderer) {
    const width = Math.max(viewport.clientWidth, 1);
    const height = Math.max(viewport.clientHeight, 1);
    renderer.setSize(width, height, false);
    const aspectChanged = Math.abs(camera.aspect - width / height) > 0.01;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (aspectChanged && meshes.size) fitView();
    dirty = true;
  }
  Streamlit.setFrameHeight(document.getElementById("workspace").offsetHeight + 4);
}

document.getElementById("reset").addEventListener("click", () => {
  for (const id of widgets.keys()) {
    updateScale(id, 1, false);
    offsets[id] = [0, 0, 0];
    refreshOffsetControls(id);
  }
  pendingOverlaps = true;
  updatePreview();
  commit(true);
});
document.getElementById("fit").addEventListener("click", fitView);
function endPointerDrag() {
  dragging = false;
  for (const widget of widgets.values()) for (const detent of widget.moveDetents) detent.end();
}
window.addEventListener("pointerup", endPointerDrag);
window.addEventListener("pointercancel", endPointerDrag);
new ResizeObserver(resize).observe(document.getElementById("workspace"));

Streamlit.events.addEventListener(Streamlit.RENDER_EVENT, (event) => {
  try {
    setLanguage(event.detail?.args?.ui_language, event.detail?.args?.ui_translations);
    const args = normalizeEditorArgs(event.detail?.args);
    if (args.source_key !== sourceKey || args.controls_key !== controlsKey || args.blending_key !== blendingKey || args.motion_key !== motionKey || args.up_dir !== viewUpDir || args.movement_key !== movementKey) rebuild(args);
    else {
      const layoutChanged = layoutKey !== args.layout_key;
      layout = args.layout;
      layoutKey = args.layout_key;
      following = args.follow;
      showAnchors = args.show_anchors;
      blending = args.blending;
      boundaryMotion = args.boundary_motion;
      solidConnections = args.solid_connections;
      solidSourceKey = args.source_key;
      showMovementAxes = args.show_movement_axes;
      // The exact server check can correct a rejected request at the same sequence.
      if ((!dragging || solidConnections?.enabled === true) && Number(args.sequence) >= sequence) {
        sequence = Number(args.sequence);
        for (const [id, value] of Object.entries(args.scales)) updateScale(id, Number(value), false);
        for (const [id, value] of Object.entries(args.offsets)) {
          offsets[id] = [...value];
          refreshOffsetControls(id);
        }
        overlapFaces = args.overlap_faces;
        showOverlaps = args.show_overlaps;
        overlapStatus = args.overlap_status;
        pendingOverlaps = false;
      }
      updatePreview();
      if (layoutChanged) fitView();
    }
    for (const widget of widgets.values()) {
      widget.input.disabled = widget.empty || Boolean(event.detail.disabled) || !widget.parameters.includes('uniform_scale');
      widget.moveInputs.forEach((input, axis) => {
        input.disabled = widget.empty || Boolean(event.detail.disabled) || !args.supports_movement
          || !widget.parameters.includes(PARAMETERS[axis + 1]);
      });
    }
    const compatibility = document.getElementById("compatibility");
    compatibility.hidden = args.supports_movement;
    localizedText(compatibility, args.supports_movement ? "" : "移動機能の更新が反映されていません。Windows側のStreamlitを再起動し、画面を再読み込みしてください。");
    localizeDocument(document);
    if (renderer && !renderer.getContext().isContextLost()) {
      errorBox.hidden = true;
      errorBox.textContent = "";
    }
    resize();
  } catch (error) {
    showError(error);
  }
});

function animate() {
  requestAnimationFrame(animate);
  if (!renderer) return;
  orbit?.update();
  if (dirty) {
    renderer.render(scene, camera);
    dirty = false;
  }
}
animate();
Streamlit.setComponentReady();
Streamlit.setFrameHeight(540);
