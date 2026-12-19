
import { bootstrapApplication } from '@angular/platform-browser';
import { provideAnimations } from '@angular/platform-browser/animations';
import { AppRootComponent } from './app/features/auth/app-root.component';
bootstrapApplication(AppRootComponent, { providers: [provideAnimations()] }).catch(err => console.error(err));
