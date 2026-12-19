import { Component, EventEmitter, Input, Output } from '@angular/core';

/** Shows a new recovery code. It is stored only as a hash, so this is the one time it can be read. */
@Component({
  selector: 'app-recovery-code',
  standalone: true,
  template: `
    <div class="recovery-box">
      <strong>Write down this recovery code</strong>
      <code data-testid="recovery-code">{{ code }}</code>
      <p>It sets a new admin password if the admin forgets it. It is shown only now and works once. Keep it away from this computer.</p>
      <button class="btn primary" type="button" data-testid="recovery-saved" (click)="saved.emit()">I have written it down</button>
    </div>
  `,
  styles: [`
    .recovery-box{display:grid;gap:10px;padding:16px;border:1px solid var(--accent);border-radius:14px;background:var(--accent-soft);color:var(--text)}
    code{font-size:17px;font-weight:800;letter-spacing:.04em;user-select:all;overflow-wrap:anywhere}
    p{margin:0;font-size:12px;line-height:1.5}
  `]
})
export class RecoveryCodeComponent {
  @Input() code = '';
  @Output() saved = new EventEmitter<void>();
}
