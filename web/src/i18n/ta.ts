/** Tamil dictionary: English text (as written in the code) → Tamil. Loaded only when Tamil is chosen. */
import d01_public from './ta/01-public';
import d02_public from './ta/02-public';
import d03_citizen from './ta/03-citizen';
import d04_citizen from './ta/04-citizen';
import d05_shared from './ta/05-shared';
import d06_shared from './ta/06-shared';
import d07_staff_clinical from './ta/07-staff-clinical';
import d08_staff_clinical from './ta/08-staff-clinical';
import d09_staff_clinical from './ta/09-staff-clinical';
import d10_staff_clinical from './ta/10-staff-clinical';
import d11_staff_ops from './ta/11-staff-ops';
import d12_staff_ops from './ta/12-staff-ops';
import d13_staff_ops from './ta/13-staff-ops';
import d14_blood_centre from './ta/14-blood-centre';
import d15_blood_centre from './ta/15-blood-centre';
import d16_enums from './ta/16-enums';
import d17_server from './ta/17-server';
import d18_server from './ta/18-server';
import d19_server from './ta/19-server';
import d20_server from './ta/20-server';
import d21_server from './ta/21-server';
import d22_missing from './ta/22-missing';
import d23_missing from './ta/23-missing';
import d24_missing from './ta/24-missing';
import d25_steps from './ta/25-steps';

const ta: Record<string, string> = { ...d01_public, ...d02_public, ...d03_citizen, ...d04_citizen, ...d05_shared, ...d06_shared, ...d07_staff_clinical, ...d08_staff_clinical, ...d09_staff_clinical, ...d10_staff_clinical, ...d11_staff_ops, ...d12_staff_ops, ...d13_staff_ops, ...d14_blood_centre, ...d15_blood_centre, ...d16_enums, ...d17_server, ...d18_server, ...d19_server, ...d20_server, ...d21_server, ...d22_missing, ...d23_missing, ...d24_missing, ...d25_steps };
export default ta;
