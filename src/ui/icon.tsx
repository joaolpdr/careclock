import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';

import type { ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * Ícones do app: SF Symbols no iOS e Material Symbols no Android.
 * Nada de emoji como ícone — emoji muda de desenho entre aparelhos e não herda a cor do tema.
 */
const ICONS = {
  pill: { ios: 'pills.fill', android: 'medication' },
  scan: { ios: 'barcode.viewfinder', android: 'barcode_scanner' },
  search: { ios: 'magnifyingglass', android: 'search' },
  prescription: { ios: 'doc.text.fill', android: 'description' },
  stock: { ios: 'shippingbox.fill', android: 'inventory_2' },
  trip: { ios: 'suitcase.fill', android: 'luggage' },
  alarm: { ios: 'alarm.fill', android: 'alarm' },
  clock: { ios: 'clock', android: 'schedule' },
  skip: { ios: 'forward.end.fill', android: 'skip_next' },
  bellOff: { ios: 'bell.slash.fill', android: 'notifications_off' },
  history: { ios: 'list.bullet.rectangle', android: 'history' },
  check: { ios: 'checkmark', android: 'check' },
  close: { ios: 'xmark', android: 'close' },
  plus: { ios: 'plus', android: 'add' },
  minus: { ios: 'minus', android: 'remove' },
  edit: { ios: 'pencil', android: 'edit' },
  torch: { ios: 'flashlight.on.fill', android: 'flashlight_on' },
  drop: { ios: 'drop.fill', android: 'water_drop' },
  syringe: { ios: 'syringe.fill', android: 'vaccines' },
  bottle: { ios: 'waterbottle.fill', android: 'sanitizer' },
  capsule: { ios: 'capsule.fill', android: 'pill' },
  blocked: { ios: 'nosign', android: 'block' },
  stop: { ios: 'stop.circle', android: 'stop_circle' },
  archive: { ios: 'archivebox', android: 'archive' },
  chevron: { ios: 'chevron.right', android: 'chevron_right' },
  settings: { ios: 'gearshape', android: 'settings' },
  dawn: { ios: 'sunrise.fill', android: 'wb_twilight' },
  morning: { ios: 'sun.max.fill', android: 'light_mode' },
  afternoon: { ios: 'sun.haze.fill', android: 'wb_sunny' },
  night: { ios: 'moon.stars.fill', android: 'bedtime' },
  lock: { ios: 'lock.fill', android: 'lock' },
  warning: { ios: 'exclamationmark.triangle.fill', android: 'warning' },
  bell: { ios: 'bell.fill', android: 'notifications' },
  camera: { ios: 'camera.fill', android: 'photo_camera' },
  photo: { ios: 'photo', android: 'image' },
  share: { ios: 'square.and.arrow.up', android: 'share' },
  cart: { ios: 'cart.fill', android: 'shopping_cart' },
  calendar: { ios: 'calendar', android: 'calendar_month' },
  trash: { ios: 'trash', android: 'delete' },
  person: { ios: 'person.fill', android: 'person' },
  people: { ios: 'person.2.fill', android: 'group' },
  phone: { ios: 'iphone', android: 'smartphone' },
  mail: { ios: 'envelope.fill', android: 'mail' },
  upload: { ios: 'arrow.up.circle.fill', android: 'upload' },
  download: { ios: 'arrow.down.circle.fill', android: 'download' },
} as const satisfies Record<string, { ios: SFSymbol; android: AndroidSymbol }>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20, color = 'text', tint }: { name: IconName; size?: number; color?: ThemeColor; tint?: string }) {
  const theme = useTheme();
  return (
    <SymbolView
      name={{ ...ICONS[name], web: ICONS[name].android }}
      size={size}
      tintColor={tint ?? theme[color]}
      resizeMode="scaleAspectFit"
      style={{ width: size, height: size }}
    />
  );
}
