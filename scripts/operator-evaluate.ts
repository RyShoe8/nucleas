import {readFileSync} from 'node:fs';
import {evaluateOperator} from '../src/lib/operator/evaluation';

if(process.argv.length!==3)throw Error('Pass one redacted company review JSON file.');
const report=evaluateOperator(JSON.parse(readFileSync(process.argv[2],'utf8')));
console.log(JSON.stringify(report,null,2));
if(report.stop)process.exitCode=2;
