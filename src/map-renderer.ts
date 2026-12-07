import { RoomOverride, ValetudoMapData, ValetudoMapLayer, ZoneRect } from './types';

const SEGMENT_PALETTE = [
  '#3B82F6', // Sapphire Blue
  '#10B981', // Emerald
  '#F59E0B', // Amber Gold
  '#8B5CF6', // Violet
  '#06B6D4', // Cyan
  '#EC4899', // Rose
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
  showObstacles: boolean;
  showPath: boolean;
  mopAttached: boolean;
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
    if (!ctx || !map || !map.layers) return [];

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return [];

    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    // 1. Subtle Blueprint Grid Background
    ctx.clearRect(0, 0, rect.width, rect.height);
    this.drawGridBackground(ctx, rect.width, rect.height);

    // Compute tight bounding box across all pixels
    this.computeBounds(map);
    const mapW = Math.max(1, this.bounds.maxX - this.bounds.minX);
    const mapH = Math.max(1, this.bounds.maxY - this.bounds.minY);
    const padding = 28;
    const scale = Math.min(
      (rect.width - padding * 2) / mapW,
      (rect.height - padding * 2) / mapH
    );

    const offsetX = (rect.width - mapW * scale) / 2 - this.bounds.minX * scale;
    const offsetY = (rect.height - mapH * scale) / 2 - this.bounds.minY * scale;
    this.transform = { scale, offsetX, offsetY };

    const toScreenX = (x: number) => x * scale + offsetX;
    const toScreenY = (y: number) => y * scale + offsetY;
    const pxSize = Math.max(1.1, scale * 1.04); // Slight overlap eliminates sub-pixel seams

    // 2. Floor Layer
    for (const layer of map.layers) {
      if (layer.type === 'floor') {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
        this.drawPixelLayer(ctx, layer, toScreenX, toScreenY, pxSize);
      }
    }

    // 3. Room Segments + Carpet Overlays
    this.roomHitboxes = [];
    let colorIdx = 0;

    for (const layer of map.layers) {
      if (layer.type === 'segment') {
        const segId = layer.metaData?.segmentId || String(colorIdx);
        const isSelected = opts.selectedSegments.includes(segId);
        const baseColor = SEGMENT_PALETTE[colorIdx % SEGMENT_PALETTE.length];
        colorIdx++;

        ctx.save();
        ctx.fillStyle = isSelected ? this.brightenHex(baseColor, 0.22) : baseColor;
        ctx.globalAlpha = isSelected ? 0.88 : 0.42;
        this.drawPixelLayer(ctx, layer, toScreenX, toScreenY, pxSize);
        ctx.restore();

        // Diagonal weave texture for detected carpets
        if (opts.showCarpet && layer.metaData?.material === 'carpet') {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
          for (let i = 0; i < layer.pixels.length; i += 2) {
            const x = layer.pixels[i];
            const y = layer.pixels[i + 1];
            if ((x + y) % 2 === 0) {
              ctx.fillRect(toScreenX(x), toScreenY(y), pxSize * 0.7, pxSize * 0.7);
            }
          }
        }

        const hitbox = this.buildRoomHitbox(layer, segId, opts.roomOverrides);
        if (hitbox) {
          this.roomHitboxes.push(hitbox);
        }
      }
    }

    // 4. Wall Layer with Subtle Drop Shadow
    for (const layer of map.layers) {
      if (layer.type === 'wall') {
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = 4;
        ctx.fillStyle = '#0f172a';
        this.drawPixelLayer(ctx, layer, toScreenX, toScreenY, pxSize * 1.15);
        ctx.restore();
      }
    }

    // 5. Restrictions (No-Go, No-Mop, Virtual Walls)
    for (const entity of map.entities || []) {
      if (entity.type === 'no_go_area' && entity.points.length >= 8) {
        this.drawPolygonRestriction(
          ctx,
          entity.points,
          map.pixelSize,
          toScreenX,
          toScreenY,
          'rgba(239, 68, 68, 0.22)',
          '#ef4444'
        );
      } else if (
        entity.type === 'no_mop_area' &&
        opts.showNoMopZones &&
        entity.points.length >= 8
      ) {
        this.drawPolygonRestriction(
          ctx,
          entity.points,
          map.pixelSize,
          toScreenX,
          toScreenY,
          opts.mopAttached ? 'rgba(14, 165, 233, 0.32)' : 'rgba(14, 165, 233, 0.14)',
          '#0ea5e9'
        );
      } else if (entity.type === 'virtual_wall' && entity.points.length >= 4) {
        ctx.save();
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(
          toScreenX(entity.points[0] / map.pixelSize),
          toScreenY(entity.points[1] / map.pixelSize)
        );
        ctx.lineTo(
          toScreenX(entity.points[2] / map.pixelSize),
          toScreenY(entity.points[3] / map.pixelSize)
        );
        ctx.stroke();
        ctx.restore();
      }
    }

    // 6. Cleaning Path with Soft Glow
    if (opts.showPath) {
      for (const entity of map.entities || []) {
        if ((entity.type === 'path' || entity.type === 'predicted_path') && entity.points.length >= 4) {
          ctx.save();
          const isPredicted = entity.type === 'predicted_path';
          ctx.strokeStyle = isPredicted
            ? 'rgba(255, 255, 255, 0.35)'
            : 'rgba(255, 255, 255, 0.88)';
          ctx.lineWidth = isPredicted ? 1.2 : 1.8;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          if (isPredicted) ctx.setLineDash([4, 4]);
          else {
            ctx.shadowColor = 'rgba(255, 255, 255, 0.45)';
            ctx.shadowBlur = 3;
          }
          ctx.beginPath();
          for (let i = 0; i < entity.points.length; i += 2) {
            const sx = toScreenX(entity.points[i] / map.pixelSize);
            const sy = toScreenY(entity.points[i + 1] / map.pixelSize);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 7. AI Obstacles
    if (opts.showObstacles) {
      for (const entity of map.entities || []) {
        if (entity.type === 'obstacle' && entity.points.length >= 2) {
          const sx = toScreenX(entity.points[0] / map.pixelSize);
          const sy = toScreenY(entity.points[1] / map.pixelSize);
          ctx.save();
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.arc(sx, sy, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 8. Room Pills & Selection Sequence Badges
    for (const room of this.roomHitboxes) {
      const sx = toScreenX(room.centerX);
      const sy = toScreenY(room.centerY);
      const selIndex = opts.selectedSegments.indexOf(room.segmentId);

      ctx.save();
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      const label = room.name;
      const metrics = ctx.measureText(label);
      const pillW = metrics.width + (selIndex >= 0 ? 30 : 16);
      const pillH = 22;

      ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 2;

      ctx.fillStyle = selIndex >= 0 ? '#0f172a' : 'rgba(15, 23, 42, 0.78)';
      ctx.beginPath();
      ctx.roundRect(sx - pillW / 2, sy - pillH / 2, pillW, pillH, 11);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      if (selIndex >= 0) {
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.arc(sx - pillW / 2 + 11, sy, 7.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#052e16';
        ctx.font = '800 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          opts.customOrder ? String(selIndex + 1) : '✓',
          sx - pillW / 2 + 11,
          sy + 0.5
        );
      } else {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, sx + (selIndex >= 0 ? 7 : 0), sy + 0.5);
      ctx.restore();
    }

    // 9. Charger & Robot Entities
    for (const entity of map.entities || []) {
      if (entity.type === 'charger_location' && entity.points.length >= 2) {
        const sx = toScreenX(entity.points[0] / map.pixelSize);
        const sy = toScreenY(entity.points[1] / map.pixelSize);
        this.drawCharger(ctx, sx, sy);
      } else if (entity.type === 'robot_position' && entity.points.length >= 2) {
        const sx = toScreenX(entity.points[0] / map.pixelSize);
        const sy = toScreenY(entity.points[1] / map.pixelSize);
        const angle = entity.metaData?.angle ?? 0;
        this.drawRobot(ctx, sx, sy, angle);
      }
    }

    // 10. Active User Zone Drawing Overlay
    if (opts.activeZone) {
      const z = opts.activeZone;
      const x = Math.min(z.x1, z.x2);
      const y = Math.min(z.y1, z.y2);
      const w = Math.abs(z.x2 - z.x1);
      const h = Math.abs(z.y2 - z.y1);

      ctx.save();
      ctx.fillStyle = 'rgba(34, 197, 94, 0.22)';
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 11. Go-To Target Pin
    if (opts.goToPin) {
      ctx.save();
      ctx.fillStyle = 'rgba(244, 63, 94, 0.25)';
      ctx.beginPath();
      ctx.arc(opts.goToPin.x, opts.goToPin.y, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.arc(opts.goToPin.x, opts.goToPin.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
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
      const dx = mapX - room.centerX;
      const dy = mapY - room.centerY;
      if (Math.hypot(dx, dy) < 18) return room.segmentId;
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

  private drawGridBackground(ctx: CanvasRenderingContext2D, width: number, height: number) {
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
    ctx.lineWidth = 1;
    const step = 24;
    for (let x = 0; x < width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private computeBounds(map: ValetudoMapData) {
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
    } else {
      this.bounds = { minX, minY, maxX, maxY };
    }
  }

  private drawPixelLayer(
    ctx: CanvasRenderingContext2D,
    layer: ValetudoMapLayer,
    toScreenX: (x: number) => number,
    toScreenY: (y: number) => number,
    pxSize: number
  ) {
    for (let i = 0; i < layer.pixels.length; i += 2) {
      ctx.fillRect(toScreenX(layer.pixels[i]), toScreenY(layer.pixels[i + 1]), pxSize, pxSize);
    }
  }

  private buildRoomHitbox(
    layer: ValetudoMapLayer,
    segId: string,
    overrides: RoomOverride[]
  ): RenderedRoomHitbox | null {
    if (!layer.pixels || layer.pixels.length === 0) return null;

    let sumX = 0;
    let sumY = 0;
    const count = layer.pixels.length / 2;
    const pixelSet = new Set<string>();

    for (let i = 0; i < layer.pixels.length; i += 2) {
      const x = layer.pixels[i];
      const y = layer.pixels[i + 1];
      sumX += x;
      sumY += y;
      pixelSet.add(`${x},${y}`);
    }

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
    ctx.save();
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const divisor = pixelSize || 5;
    for (let i = 0; i < points.length; i += 2) {
      const sx = toScreenX(points[i] / divisor);
      const sy = toScreenY(points[i + 1] / divisor);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawCharger(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.save();
    ctx.fillStyle = 'rgba(34, 197, 94, 0.25)';
    ctx.beginPath();
    ctx.arc(x, y, 13, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  private drawRobot(ctx: CanvasRenderingContext2D, x: number, y: number, angleDeg: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((angleDeg * Math.PI) / 180);

    // Directional FOV / heading cone
    const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, 26);
    grad.addColorStop(0, 'rgba(59, 130, 246, 0.55)');
    grad.addColorStop(1, 'rgba(59, 130, 246, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 26, -Math.PI / 4.5, Math.PI / 4.5);
    ctx.closePath();
    ctx.fill();

    // Outer ambient ring
    ctx.fillStyle = 'rgba(59, 130, 246, 0.2)';
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();

    // Robot chassis
    ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
    ctx.shadowBlur = 5;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Forward LiDAR turret dot
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.arc(4.2, 0, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private brightenHex(hex: string, factor: number): string {
    const num = parseInt(hex.replace('#', ''), 16);
    const r = Math.min(255, Math.round(((num >> 16) & 0xff) * (1 + factor)));
    const g = Math.min(255, Math.round(((num >> 8) & 0xff) * (1 + factor)));
    const b = Math.min(255, Math.round((num & 0xff) * (1 + factor)));
    return `rgb(${r}, ${g}, ${b})`;
  }
}
