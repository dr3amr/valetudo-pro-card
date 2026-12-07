export interface RoomOverride {
  id: string;
  name?: string;
  icon?: string;
}

export interface MapCropConfig {
  top?: number;    // 0.0 - 0.45 (fraction of map height to crop from top)
  bottom?: number; // 0.0 - 0.45
  left?: number;   // 0.0 - 0.45
  right?: number;  // 0.0 - 0.45
}

export interface ValetudoProCardConfig {
  type: string;
  entity: string;
  mqtt_base_topic?: string;
  title?: string;
  map_options?: {
    show_carpet?: boolean;
    show_no_mop_zones?: boolean;
    show_no_go_zones?: boolean;
    show_virtual_walls?: boolean;
    show_obstacles?: boolean;
    show_path?: boolean;
    show_room_labels?: boolean;
    show_charger?: boolean;
    show_robot?: boolean;
    map_height?: number;
    rotate?: 0 | 90 | 180 | 270;
    crop?: MapCropConfig;
  };
  features?: {
    show_header?: boolean;
    show_attachments?: boolean;
    show_battery?: boolean;
    show_transport_bar?: boolean;
    show_mode_header?: boolean;
    show_tiles_grid?: boolean;
    show_presets?: boolean;
    show_statistics?: boolean;
    show_consumables?: boolean;
    show_dock_actions?: boolean;
    enable_custom_room_order?: boolean;
  };
  room_overrides?: RoomOverride[];
}

export interface DiscoveredConsumable {
  id: string;
  name: string;
  entityId: string;
  remainingPercent: number;
  remainingMinutes?: number;
  remainingHours?: number;
  resetTopic?: string;
}

export interface DiscoveredAttachment {
  type: 'dustbin' | 'watertank' | 'mop';
  label: string;
  entityId: string;
  attached: boolean;
}

export interface DiscoveredRobotProfile {
  vendor: string;
  model: string;
  mqttBaseTopic: string;
  topicAutoDetected: boolean;
  capabilities: string[];
  consumables: DiscoveredConsumable[];
  attachments: DiscoveredAttachment[];
  controls: {
    fanSpeedEntity?: string;
    waterUsageEntity?: string;
    operationModeEntity?: string;
    carpetModeEntity?: string;
    carpetSensorModeEntity?: string;
    autoEmptyButton?: string;
    mopWashButton?: string;
    mopDryButton?: string;
    batteryEntity?: string;
    areaStatEntity?: string;
    timeStatEntity?: string;
    totalAreaStatEntity?: string;
    totalTimeStatEntity?: string;
    totalCountStatEntity?: string;
  };
}

export interface ValetudoMapLayer {
  type: 'floor' | 'wall' | 'segment' | string;
  pixels: number[];
  compressedPixels?: number[];
  metaData?: {
    segmentId?: string;
    name?: string;
    active?: boolean;
    area?: number;
    material?: string;
  };
}

export interface ValetudoMapEntity {
  type:
    | 'robot_position'
    | 'charger_location'
    | 'virtual_wall'
    | 'no_go_area'
    | 'no_mop_area'
    | 'path'
    | 'predicted_path'
    | 'go_to_target'
    | 'active_zone'
    | 'obstacle'
    | string;
  points: number[];
  metaData?: {
    angle?: number;
    label?: string;
    id?: string;
    confidence?: number;
  };
}

export interface ValetudoMapData {
  size: { x: number; y: number };
  pixelSize: number;
  layers: ValetudoMapLayer[];
  entities: ValetudoMapEntity[];
}

export interface ZoneRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
