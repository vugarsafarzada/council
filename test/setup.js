// Gives the tests a known boss, like COUNCIL_USER does for a real installation.
// Author: Vugar Safarzada
process.env.COUNCIL_USER = 'Vugar Safarzada';
// Progress logs of topics without a folder must not land in the repository.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.COUNCIL_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'council-home-'));
