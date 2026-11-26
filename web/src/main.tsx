import { loadLanguage } from './lib/i18n';
import './styles.css';
import './brand.css';
import './assistant.css';

// The Tamil dictionary (if chosen) loads before the app's modules run, so text defined at module
// level is translated too. English users skip straight to the app.
void loadLanguage().then(() => import('./boot'));
