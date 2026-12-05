// The extension's service worker: the toolbar button opens the side panel
// and gives it the tab it was clicked on (./platform/actionClick). Nothing
// else runs here; the panel does all the work.

import { installBackground } from './platform/actionClick';

installBackground(chrome);
