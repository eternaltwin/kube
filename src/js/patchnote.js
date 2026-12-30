// Mise en forme d'un patchnote (page Nouveautés, et son aperçu dans le panneau admin).
import { formatPost } from './save.js';

// sous-titres connus : une icône devant
const ICONS = [[/^nouveaut/i, 'img/icons/r_found60.png?v=3'], [/^changement/i, 'img/icons/gerer.gif'], [/^correct/i, 'img/icons/tuto.gif']];
// corps : les lignes qui commencent par « - » deviennent une liste à puces
export function patchnoteBody(text) {
	const parts = formatPost(text, false, false, true).split(/(<span class="posttitle">[\s\S]*?<\/span>|<br>)/).filter(t => t !== '');
	let out = '', li = [];
	const flush = () => { if (li.length) out += '<ul class="pnlist">' + li.map(x => `<li>${x}</li>`).join('') + '</ul>'; li = []; };
	for (const t of parts) {
		if (t.startsWith('- ')) li.push(t.slice(2));
		else if (t === '<br>') { if (!li.length) out += t; }
		else {
			flush();
			const m = t.match(/^<span class="posttitle">([\s\S]*)<\/span>$/), ic = m && ICONS.find(([re]) => re.test(m[1].trim()));
			out += ic ? `<span class="posttitle"><img src="${ic[1]}" alt="">${m[1]}</span>` : t;
		}
	}
	flush();
	return out.replace(/(<\/span>)<br>/g, '$1');
}
