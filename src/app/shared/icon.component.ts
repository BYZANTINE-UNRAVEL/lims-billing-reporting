import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

const PATHS = {
  plus: 'M12 5v14M5 12h14',
  save: 'M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  print: 'M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7z',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  clear: 'M6 6l12 12M18 6L6 18',
  back: 'M19 12H5M11 6l-6 6 6 6',
  next: 'M5 12h14M13 6l6 6-6 6',
  check: 'M5 12l5 5L20 7',
  chat: 'M4 20l1.5-4A8 8 0 1 1 8.5 19z',
  rupee: 'M7 4h10M7 9h10M7 4c8 0 8 9 0 9l8 7',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15M10 11v6M14 11v6'
};
export type IconName = keyof typeof PATHS;

/** Small line icon for buttons; takes the button's text colour. */
@Component({
  selector: 'app-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="paths[name]"/></svg>`,
  styles: [`:host{display:inline-flex;flex:none}svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}`]
})
export class IconComponent {
  @Input({ required: true }) name!: IconName;
  readonly paths = PATHS;
}
