// Stylized procedural asset generator: Jet Black, Warm Cream, and Signal Orange (zero blue)

export class StylizedAssetBank {
  constructor() {
    this.patterns = {};
    this.weaponSprites = {};
    this.pickupIcons = {};
    this._built = false;
  }

  ensureBuilt(ctx) {
    if (this._built) return;
    this._built = true;
    this.patterns.concrete = this._createConcretePattern(ctx);
    this.patterns.steel = this._createSteelPattern(ctx);
    this.patterns.crate = this._createCratePattern(ctx);
    this.patterns.pillar = this._createPillarPattern(ctx);

    this.weaponSprites.rifle = this._buildWeaponSprite('rifle');
    this.weaponSprites.smg = this._buildWeaponSprite('smg');
    this.weaponSprites.shotgun = this._buildWeaponSprite('shotgun');
    this.weaponSprites.sniper = this._buildWeaponSprite('sniper');
    this.weaponSprites.bazooka = this._buildWeaponSprite('bazooka');
    this.weaponSprites.melee = this._buildWeaponSprite('melee');

    this.pickupIcons.medkit = this._buildPickupIcon('medkit');
    this.pickupIcons.fuel = this._buildPickupIcon('fuel');
    this.pickupIcons.grenade = this._buildPickupIcon('grenade');
  }

  _makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')];
  }

  _createConcretePattern(mainCtx) {
    const [c, g] = this._makeCanvas(64, 64);
    g.fillStyle = '#292623';
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#332f2b';
    g.fillRect(2, 2, 28, 28);
    g.fillRect(34, 34, 28, 28);
    g.strokeStyle = '#171513';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, 32);
    g.lineTo(64, 32);
    g.moveTo(32, 0);
    g.lineTo(32, 32);
    g.moveTo(16, 32);
    g.lineTo(16, 64);
    g.stroke();
    g.fillStyle = 'rgba(245, 239, 230, 0.06)';
    g.fillRect(8, 10, 4, 4);
    g.fillRect(46, 18, 3, 3);
    g.fillRect(24, 48, 4, 4);
    return mainCtx.createPattern(c, 'repeat');
  }

  _createSteelPattern(mainCtx) {
    const [c, g] = this._makeCanvas(48, 48);
    g.fillStyle = '#1a1817';
    g.fillRect(0, 0, 48, 48);
    g.fillStyle = '#262321';
    g.fillRect(0, 0, 48, 6);
    g.strokeStyle = 'rgba(245, 239, 230, 0.08)';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(-12, 48);
    g.lineTo(36, 0);
    g.moveTo(12, 48);
    g.lineTo(60, 0);
    g.stroke();
    g.fillStyle = '#6e6559';
    for (const rx of [8, 24, 40]) {
      g.beginPath();
      g.arc(rx, 14, 2, 0, Math.PI * 2);
      g.arc(rx, 36, 2, 0, Math.PI * 2);
      g.fill();
    }
    return mainCtx.createPattern(c, 'repeat');
  }

  _createCratePattern(mainCtx) {
    const [c, g] = this._makeCanvas(48, 48);
    g.fillStyle = '#7c3410';
    g.fillRect(0, 0, 48, 48);
    g.fillStyle = '#9a4316';
    g.fillRect(4, 4, 40, 40);
    g.strokeStyle = '#3b1806';
    g.lineWidth = 3;
    g.strokeRect(2, 2, 44, 44);
    g.beginPath();
    g.moveTo(4, 4);
    g.lineTo(44, 44);
    g.moveTo(44, 4);
    g.lineTo(4, 44);
    g.stroke();
    return mainCtx.createPattern(c, 'repeat');
  }

  _createPillarPattern(mainCtx) {
    const [c, g] = this._makeCanvas(48, 48);
    g.fillStyle = '#211e1c';
    g.fillRect(0, 0, 48, 48);
    g.fillStyle = '#38332f';
    g.fillRect(6, 0, 12, 48);
    g.fillRect(30, 0, 10, 48);
    g.fillStyle = 'rgba(245, 239, 230, 0.05)';
    g.fillRect(8, 0, 4, 48);
    return mainCtx.createPattern(c, 'repeat');
  }

  _buildWeaponSprite(type) {
    const [c, g] = this._makeCanvas(76, 28);
    g.translate(22, 14);
    g.lineJoin = 'round';
    g.lineCap = 'round';

    const outline = (drawFn) => {
      g.save();
      g.strokeStyle = '#090909';
      g.lineWidth = 4;
      drawFn();
      g.restore();
      drawFn();
    };

    if (type === 'rifle') {
      outline(() => {
        g.fillStyle = '#292623';
        g.fillRect(-16, -3, 12, 7);
        g.fillStyle = '#575049';
        g.fillRect(-5, -5, 22, 9);
        g.fillStyle = '#141312';
        g.fillRect(2, 3, 6, 9);
        g.fillStyle = '#d6ccb8';
        g.fillRect(16, -3, 16, 4);
        g.fillStyle = '#ff6a1a';
        g.fillRect(1, -8, 9, 3);
      });
    } else if (type === 'smg') {
      outline(() => {
        g.fillStyle = '#1c1917';
        g.fillRect(-10, -4, 18, 9);
        g.fillStyle = '#f5efe6';
        g.fillRect(-6, -3, 10, 4);
        g.fillStyle = '#575049';
        g.fillRect(8, -2, 10, 4);
        g.fillStyle = '#ff6a1a';
        g.fillRect(1, 4, 5, 10);
      });
    } else if (type === 'shotgun') {
      outline(() => {
        g.fillStyle = '#9a3412';
        g.fillRect(-16, -2, 13, 7);
        g.fillStyle = '#44403c';
        g.fillRect(-4, -5, 16, 8);
        g.fillStyle = '#f5efe6';
        g.fillRect(12, -4, 18, 4);
        g.fillStyle = '#ff6a1a';
        g.fillRect(12, 0, 12, 4);
      });
    } else if (type === 'sniper') {
      outline(() => {
        g.fillStyle = '#111010';
        g.fillRect(-18, -3, 14, 7);
        g.fillStyle = '#292524';
        g.fillRect(-5, -5, 20, 8);
        g.fillStyle = '#e7dfd3';
        g.fillRect(15, -3, 24, 3);
        g.fillStyle = '#ff6a1a';
        g.fillRect(15, -1, 20, 2);
        g.fillStyle = '#44403c';
        g.fillRect(-1, -10, 16, 5);
        g.fillStyle = '#ff6a1a';
        g.fillRect(12, -9, 3, 3);
      });
    } else if (type === 'bazooka') {
      outline(() => {
        g.fillStyle = '#3f3b32';
        g.fillRect(-18, -7, 42, 13);
        g.fillStyle = '#ff6a1a';
        g.fillRect(10, -7, 6, 13);
        g.fillStyle = '#1c1917';
        g.fillRect(23, -8, 6, 15);
        g.fillRect(-20, -8, 4, 15);
        g.fillStyle = '#111010';
        g.fillRect(-2, 5, 6, 8);
      });
    } else if (type === 'melee') {
      outline(() => {
        // Combat knife for Arms Race final tier
        g.fillStyle = '#ff6a1a';
        g.fillRect(-10, -3, 11, 6);
        g.fillStyle = '#1c1917';
        g.fillRect(0, -6, 4, 12);
        g.fillStyle = '#fcf9f2';
        g.beginPath();
        g.moveTo(4, -4);
        g.lineTo(24, -1);
        g.lineTo(19, 4);
        g.lineTo(4, 4);
        g.closePath();
        g.fill();
      });
    }
    return c;
  }

  _buildPickupIcon(type) {
    const [c, g] = this._makeCanvas(32, 32);
    g.translate(16, 16);
    if (type === 'medkit') {
      g.fillStyle = '#fcf9f2';
      g.strokeStyle = '#111111';
      g.lineWidth = 2.5;
      g.beginPath();
      g.roundRect(-11, -9, 22, 18, 4);
      g.fill();
      g.stroke();
      g.fillStyle = '#dc2626';
      g.fillRect(-2.5, -6, 5, 12);
      g.fillRect(-6, -2.5, 12, 5);
    } else if (type === 'fuel') {
      g.fillStyle = '#ea580c';
      g.strokeStyle = '#111111';
      g.lineWidth = 2.5;
      g.beginPath();
      g.roundRect(-9, -11, 18, 22, 4);
      g.fill();
      g.stroke();
      g.fillStyle = '#fcf9f2';
      g.beginPath();
      g.moveTo(2, -7);
      g.lineTo(-4, 1);
      g.lineTo(1, 1);
      g.lineTo(-2, 8);
      g.lineTo(5, -1);
      g.lineTo(0, -1);
      g.closePath();
      g.fill();
    } else if (type === 'grenade') {
      g.fillStyle = '#3f3b32';
      g.strokeStyle = '#111111';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(0, 2, 9, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = '#d6ccb8';
      g.fillRect(-3, -10, 6, 5);
      g.strokeStyle = '#ff6a1a';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(4, -8, 3, 0, Math.PI * 2);
      g.stroke();
    }
    return c;
  }
}
