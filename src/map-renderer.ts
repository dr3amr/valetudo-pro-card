import { MapCropConfig, RoomOverride, ValetudoMapData, ValetudoMapLayer, ZoneRect } from './types';

const SEGMENT_PALETTE = [
  '#5B84B1',
  '#6B9E78',
  '#C99A4E',
  '#8E7DBE',
  '#5899A8',
  '#B87373',
];

export interface RenderedRoomHitbox {
  segmentId: string;
  name: string;
  centerX: number;
  centerY: number;
  pixelSet: Set<string>;
}

export interface RenderOptions {
  selectedSegments: string[];
  customOrder: boolean;
  showCarpet: boolean;
  showNoMopZones: boolean;
  showNoGoZones: boolean;
  showVirtualWalls: boolean;
  showObstacles: boolean;
  showPath: boolean;
  showRoomLabels: boolean;
  showCharger: boolean;
  showRobot: boolean;
  mopAttached: boolean;
  crop: MapCropConfig;
  roomOverrides: RoomOverride[];
  activeZone: ZoneRect | null;
  goToPin: { x: number; y: number } | null;
}

export class ValetudoMapRenderer {
  private roomHitboxes: RenderedRoomHitbox[] = [];
  private bounds = { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
  private transform = { scale: 1, offsetX: 0, offsetY: 0 };

  public render(
    canvas: HTMLCanvasElement,
    map: ValetudoMapData,
    opts: RenderOptions
  ): RenderedRoomHitbox[] {
    const ctx = canvas.getContext('2d');
    if (!ctx || !map || !Array.isArray(map.layers)) return [];

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return [];

    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.scale(dpr, dpr);

    // Full transparency outside the scanned map
    ctx.clearRect(0, 0, rect.width, rect.height);

    this.computeCroppedBounds(map, opts.crop);
    const mapW = Math.max(1, this.bounds.maxX - this.bounds.minX);
    const mapH = Math.max(1, this.bounds.maxY - this.bounds.minY);
    const padding = 16;
    const scale = Math.min(
      (rect.width - padding * 2) / mapW,
      (rect.height - padding * 2) / mapH
    );

    const offsetX = (rect.width - mapW * scale) / 2 - this.bounds.minX * scale;
    const offsetY = (rect.height - mapH * scale) / 2 - this.bounds.minY * scale;
    this.transform = { scale, offsetX, offsetY };

    const toScreenX = (x: number) => x * scale + offsetX;
    const toScreenY = (y: number) => y * scale + offsetY;
    const pxSize = Math.max(1, scale * 1.02);

    const isInsideCrop = (x: number, y: number) =>
      x >= this.bounds.minX &&
      x <= this.bounds.maxX &&
      y >= this.bounds.minY &&
      y <= this.bounds.maxY;

    // Clip rendering strictly to the cropped map area
    ctx.save();
    ctx.beginPath();
    ctx.rect(
      toScreenX(this.bounds.minX),
      toScreenY(this.bounds.minY),
      mapW * scale,
      mapH * scale
    );
    ctx.clip();

    // 1. Scanned Floor Pixels Only (transparent outside)
    for (const layer of map.layers) {
      if (layer.type === 'floor') {
        ctx.fillStyle = 'rgba(160, 170, 185, 0.24)';
        this.drawFilteredPixels(ctx, layer, isInsideCrop, toScreenX, toScreenY, pxSize);
      }
    }

    // 2. Room Segments + Plain Carpet Hatch
    this.roomHitboxes = [];
    let colorIdx = 0;

    for (const layer of map.layers) {
      if (layer.type === 'segment') {
        const segId = layer.metaData?.segmentId || String(colorIdx);
        const isSelected = opts.selectedSegments.includes(segId);
        const baseColor = SEGMENT_PALETTE[colorIdx % SEGMENT_PALETTE.length];
        colorIdx++;

        ctx.fillStyle = baseColor;
        ctx.globalAlpha = isSelected ? 0.85 : 0.45;
        this.drawFilteredPixels(ctx, layer, isInsideCrop, toScreenX, toScreenY, pxSize);
        ctx.globalAlpha = 1.0;

        if (opts.showCarpet && layer.metaData?.material === 'carpet') {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
          for (let i = 0; i < layer.pixels.length; i += 2) {
            const x = layer.pixels[i];
            const y = layer.pixels[i + 1];
            if (isInsideCrop(x, y) && (x + y) % 3 === 0) {
              ctx.fillRect(toScreenX(x), toScreenY(y), pxSize * 0.8, pxSize * 0.8);
            }
          }
        }

        const hitbox = this.buildRoomHitbox(layer, segId, opts.roomOverrides, isInsideCrop);
        if (hitbox) {
          this.roomHitboxes.push(hitbox);
        }
      }
    }

    // 3. Plain Walls (no shadow or haze)
    for (const layer of map.layers) {
      if (layer.type === 'wall') {
        ctx.fillStyle = '#334155';
        this.drawFilteredPixels(ctx, layer, isInsideCrop, toScreenX, toScreenY, pxSize * 1.1);
      }
    }

    // 4. Restrictions (No-Go, No-Mop, Virtual Walls)
    const pixelSize = map.pixelSize || 5;
    for (const entity of map.entities || []) {
      if (entity.type === 'no_go_area' && opts.showNoGoZones && entity.points.length >= 8) {
        this.drawPolygonRestriction(
          ctx,
          entity.points,
          pixelSize,
          toScreenX,
          toScreenY,
          'rgba(220, 38, 38, 0.22)',
          '#dc2626'
        );
      } else if (entity.type === 'no_mop_area' && opts.showNoMopZones && entity.points.length >= 8) {
        this.drawPolygonRestriction(
          ctx,
          entity.points,
          pixelSize,
          toScreenX,
          toScreenY,
          opts.mopAttached ? 'rgba(2, 132, 199, 0.30)' : 'rgba(2, 132, 199, 0.14)',
          '#0284c7'
        );
      } else if (entity.type === 'virtual_wall' && opts.showVirtualWalls && entity.points.length >= 4) {
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(toScreenX(entity.points[0] / pixelSize), toScreenY(entity.points[1] / pixelSize));
        ctx.lineTo(toScreenX(entity.points[2] / pixelSize), toScreenY(entity.points[3] / pixelSize));
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 5. Plain Cleaning Path
    if (opts.showPath) {
      for (const entity of map.entities || []) {
        if ((entity.type === 'path' || entity.type === 'predicted_path') && entity.points.length >= 4) {
          ctx.strokeStyle =
            entity.type === 'predicted_path'
              ? 'rgba(226, 232, 240, 0.45)'
              : 'rgba(248, 250, 252, 0.85)';
          ctx.lineWidth = entity.type === 'predicted_path' ? 1.2 : 1.6;
          if (entity.type === 'predicted_path') ctx.setLineDash([4, 4]);
          ctx.beginPath();
          for (let i = 0; i < entity.points.length; i += 2) {
            const sx = toScreenX(entity.points[i] / pixelSize);
            const sy = toScreenY(entity.points[i + 1] / pixelSize);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    // 6. Plain Obstacles
    if (opts.showObstacles) {
      for (const entity of map.entities || []) {
        if (entity.type === 'obstacle' && entity.points.length >= 2) {
          const sx = toScreenX(entity.points[0] / pixelSize);
          const sy = toScreenY(entity.points[1] / pixelSize);
          ctx.fillStyle = '#d97706';
          ctx.beginPath();
          ctx.arc(sx, sy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }

    // 7. Room Labels & Order Badges
    if (opts.showRoomLabels) {
      for (const room of this.roomHitboxes) {
        const sx = toScreenX(room.centerX);
        const sy = toScreenY(room.centerY);
        const selIndex = opts.selectedSegments.indexOf(room.segmentId);

        ctx.font = '600 11px system-ui, -apple-system, sans-serif';
        const metrics = ctx.measureText(room.name);
        const pillW = metrics.width + (selIndex >= 0 ? 28 : 14);
        const pillH = 20;

        ctx.fillStyle = selIndex >= 0 ? '#1e293b' : 'rgba(30, 41, 59, 0.78)';
        ctx.beginPath();
        ctx.roundRect(sx - pillW / 2, sy - pillH / 2, pillW, pillH, 10);
        ctx.fill();

        if (selIndex >= 0) {
          ctx.strokeStyle = '#4ade80';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.fillStyle = '#4ade80';
          ctx.beginPath();
          ctx.arc(sx - pillW / 2 + 10, sy, 7, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#0f172a';
          ctx.font = '700 10px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            opts.customOrder ? String(selIndex + 1) : '✓',
            sx - pillW / 2 + 10,
            sy + 0.5
          );
        }

        ctx.fillStyle = '#f8fafc';
        ctx.font = '600 11px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(room.name, sx + (selIndex >= 0 ? 7 : 0), sy + 0.5);
      }
    }

    // 8. Charger & Robot (Plain vector without blue haze)
    for (const entity of map.entities || []) {
      if (entity.type === 'charger_location' && opts.showCharger && entity.points.length >= 2) {
        const sx = toScreenX(entity.points[0] / pixelSize);
        const sy = toScreenY(entity.points[1] / pixelSize);
        ctx.fillStyle = '#16a34a';
        ctx.beginPath();
        ctx.arc(sx, sy, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      } else if (entity.type === 'robot_position' && opts.showRobot && entity.points.length >= 2) {
        const sx = toScreenX(entity.points[0] / pixelSize);
        const sy = toScreenY(entity.points[1] / pixelSize);
        const angle = entity.metaData?.angle ?? 0;
        this.drawPlainRobot(ctx, sx, sy, angle);
      }
    }

    ctx.restore();

    // 9. Active Zone Selection Box
    if (opts.activeZone) {
      const z = opts.activeZone;
      ctx.fillStyle = 'rgba(74, 222, 128, 0.2)';
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2;
      ctx.fillRect(
        Math.min(z.x1, z.x2),
        Math.min(z.y1, z.y2),
        Math.abs(z.x2 - z.x1),
        Math.abs(z.y2 - z.y1)
      );
      ctx.strokeRect(
        Math.min(z.x1, z.x2),
        Math.min(z.y1, z.y2),
        Math.abs(z.x2 - z.x1),
        Math.abs(z.y2 - z.y1)
      );
    }

    // 10. Go-To Pin
    if (opts.goToPin) {
      ctx.fillStyle = '#e11d48';
      ctx.beginPath();
      ctx.arc(opts.goToPin.x, opts.goToPin.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    return this.roomHitboxes;
  }

  public hitTestRoom(screenX: number, screenY: number): string | null {
    const mapX = Math.round((screenX - this.transform.offsetX) / this.transform.scale);
    const mapY = Math.round((screenY - this.transform.offsetY) / this.transform.scale);

    const key = `${mapX},${mapY}`;
    for (const room of this.roomHitboxes) {
      if (room.pixelSet.has(key)) return room.segmentId;
    }

    for (const room of this.roomHitboxes) {
      if (Math.hypot(mapX - room.centerX, mapY - room.centerY) < 18) {
        return room.segmentId;
      }
    }
    return null;
  }

  public screenToValetudoCoords(
    screenX: number,
    screenY: number,
    pixelSize: number
  ): [number, number] {
    const mapX = (screenX - this.transform.offsetX) / this.transform.scale;
    const mapY = (screenY - this.transform.offsetY) / this.transform.scale;
    return [Math.round(mapX * pixelSize), Math.round(mapY * pixelSize)];
  }

  private computeCroppedBounds(map: ValetudoMapData, crop: MapCropConfig) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const layer of map.layers) {
      for (let i = 0; i < layer.pixels.length; i += 2) {
        const x = layer.pixels[i];
        const y = layer.pixels[i + 1];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }

    if (minX === Infinity) {
      this.bounds = { minX: 0, minY: 0, maxX: 500, maxY: 500 };
      return;
    }

    const rawW = Math.max(1, maxX - minX);
    const rawH = Math.max(1, maxY - minY);
    const cLeft = Math.min(0.45, Math.max(0, crop.left || 0));
    const cRight = Math.min(0.45, Math.max(0, crop.right || 0));
    const cTop = Math.min(0.45, Math.max(0, crop.top || 0));
    const cBottom = Math.min(0.45, Math.max(0, crop.bottom || 0));

    this.bounds = {
      minX: minX + rawW * cLeft,
      maxX: maxX - rawW * cRight,
      minY: minY + rawH * cTop,
      maxY: maxY - rawH * cBottom,
    };
  }

  private drawFilteredPixels(
    ctx: CanvasRenderingContext2D,
    layer: ValetudoMapLayer,
    isInsideCrop: (x: number, y: number) => boolean,
    toScreenX: (x: number) => number,
    toScreenY: (y: number) => number,
    pxSize: number
  ) {
    for (let i = 0; i < layer.pixels.length; i += 2) {
      const x = layer.pixels[i];
      const y = layer.pixels[i + 1];
      if (isInsideCrop(x, y)) {
        ctx.fillRect(toScreenX(x), toScreenY(y), pxSize, pxSize);
      }
    }
  }

  private buildRoomHitbox(
    layer: ValetudoMapLayer,
    segId: string,
    overrides: RoomOverride[],
    isInsideCrop: (x: number, y: number) => boolean
  ): RenderedRoomHitbox | null {
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    const pixelSet = new Set<string>();

    for (let i = 0; i < layer.pixels.length; i += 2) {
      const x = layer.pixels[i];
      const y = layer.pixels[i + 1];
      if (!isInsideCrop(x, y)) continue;
      sumX += x;
      sumY += y;
      count++;
      pixelSet.add(`${x},${y}`);
    }

    if (count === 0) return null;

    const override = overrides.find((o) => o.id === segId);
    const name = override?.name || layer.metaData?.name || `Room ${segId}`;

    return {
      segmentId: segId,
      name,
      centerX: sumX / count,
      centerY: sumY / count,
      pixelSet,
    };
  }

  private drawPolygonRestriction(
    ctx: CanvasRenderingContext2D,
    points: number[],
    pixelSize: number,
    toScreenX: (x: number) => number,
    toScreenY: (y: number) => number,
    fill: string,
    stroke: string
  ) {
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 2) {
      const sx = toScreenX(points[i] / pixelSize);
      const sy = toScreenY(points[i + 1] / pixelSize);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  private drawPlainRobot(ctx: CanvasRenderingContext2D, x: number, y: number, angleDeg: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((angleDeg * Math.PI) / 180);

    // Simple direction pointer triangle (no gradient/haze)
    ctx.fillStyle = 'rgba(226, 232, 240, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(18, -7);
    ctx.lineTo(18, 7);
    ctx.closePath();
    ctx.fill();

    // Solid robot circle
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Direction dot
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(4, 0, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}
