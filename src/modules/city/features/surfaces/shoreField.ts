import { ClampToEdgeWrapping, DataTexture, LinearFilter, RedFormat, UnsignedByteType } from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { texture, vec2 } from 'three/tsl';
import type { CityData } from '../../model/cityData';

export type Shore = CityData['shore'];

export function createShoreTexture(shore: Shore): DataTexture {
  const shoreTexture = new DataTexture(shore.data, shore.width, shore.height, RedFormat, UnsignedByteType);
  shoreTexture.magFilter = LinearFilter;
  shoreTexture.minFilter = LinearFilter;
  shoreTexture.wrapS = ClampToEdgeWrapping;
  shoreTexture.wrapT = ClampToEdgeWrapping;
  shoreTexture.needsUpdate = true;
  return shoreTexture;
}

export function shoreDistanceAt(shore: DataTexture, area: Shore, xz: Node<'vec2'>): Node<'float'> {
  const extent = vec2(area.width * area.texelMeters, area.height * area.texelMeters);
  return texture(shore, xz.sub(vec2(area.minX, area.minZ)).div(extent)).r.mul(255).sub(128).mul(2);
}
