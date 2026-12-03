import { normalizeBlending } from "./boundary_blending.js";
import { normalizeMovementFrames } from "./translation_frames.js";
import { normalizeOverlapFaces } from "./overlap_highlights.js";
import { normalizeBoundaryMotion } from "./boundary_motion.js";
import { normalizeSolidConnections } from "./connection_constraints.js";
import { normalizeEditControls } from "./edit_controls.js";

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function inferredMovement(parts) {
  const lower = [Infinity, Infinity, Infinity], upper = [-Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    for (const point of part.vertices) {
      for (let axis = 0; axis < 3; axis += 1) {
        lower[axis] = Math.min(lower[axis], point[axis]);
        upper[axis] = Math.max(upper[axis], point[axis]);
      }
    }
  }
  const extent = Math.max(...upper.map((value, axis) => value - lower[axis]));
  const limit = Number.isFinite(extent) && extent > 0 ? extent : 1;
  return { limit, step: limit / 1000 };
}

export function normalizeEditorArgs(value) {
  const args = record(value);
  if (!Array.isArray(args.parts) || !args.parts.length || typeof args.source_key !== "string" || !args.source_key) {
    throw new Error("編集用のパーツデータを受け取れませんでした。画面を再読み込みしてください。");
  }
  const rawScales = record(args.scales), rawOffsets = record(args.offsets);
  const scales = {}, offsets = {};
  for (const part of args.parts) {
    const id = String(part.part_id);
    const scale = rawScales[id] ?? 1;
    const offset = rawOffsets[id] ?? [0, 0, 0];
    if (typeof scale !== "number" || !Number.isFinite(scale) || scale < 0.1 || scale > 3) {
      throw new Error("パーツの倍率が不正です。");
    }
    if (!Array.isArray(offset) || offset.length !== 3 || !offset.every(item => typeof item === "number" && Number.isFinite(item))) {
      throw new Error("パーツのX/Y/Z移動量が不正です。");
    }
    scales[id] = scale;
    offsets[id] = [...offset];
  }
  const rawMovement = record(args.movement);
  const hasMovement = Number.isFinite(rawMovement.limit) && rawMovement.limit > 0 && Number.isFinite(rawMovement.step) && rawMovement.step > 0;
  const movement = hasMovement ? { limit: rawMovement.limit, step: rawMovement.step } : inferredMovement(args.parts);
  const rawLayout = record(args.layout);
  const editControls = normalizeEditControls(args.edit_controls, args.parts);
  const layout = { ...rawLayout,
    connections: Array.isArray(rawLayout.connections) ? rawLayout.connections : [],
    attachments: Array.isArray(rawLayout.attachments) ? rawLayout.attachments : [] };
  return { ...args, scales, offsets, movement, layout,
    ui_language: args.ui_language === 'en' ? 'en' : 'ja',
    ui_translations: record(args.ui_translations),
    edit_controls: editControls, controls_key: JSON.stringify(editControls),
    blending: normalizeBlending(args.blending, args.parts),
    solid_connections: normalizeSolidConnections(args.solid_connections, args.parts, args.source_key),
    boundary_motion: normalizeBoundaryMotion(args.boundary_motion, args.parts), motion_key: args.motion_key ?? "legacy",
    movement_frames: normalizeMovementFrames(args.movement_frames, args.parts), movement_key: args.movement_key ?? "input_xyz",
    show_movement_axes: args.show_movement_axes === true,
    overlap_faces: normalizeOverlapFaces(args.overlap_faces, args.parts), show_overlaps: args.show_overlaps === true,
    overlap_status: typeof args.overlap_status === "string" ? args.overlap_status : "",
    blending_key: args.blending_key ?? "legacy",
    source_key: args.source_key,
    sequence: Number.isInteger(args.sequence) && args.sequence >= 0 ? args.sequence : 0,
    layout_key: args.layout_key ?? JSON.stringify(layout),
    up_dir: /^[+-][XYZ]$/.test(args.up_dir) ? args.up_dir : "+Z",
    follow: args.follow === true,
    show_anchors: args.show_anchors === true,
    supports_movement: hasMovement && args.offsets !== null && typeof args.offsets === "object" && !Array.isArray(args.offsets) };
}
