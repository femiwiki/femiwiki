// After Claude opens or edits a femiwiki PR, block until its ```wikitext update note is Korean,
// or present when the bumps would copy its English title instead (wired up in coding-conventions.md)
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The categories of coding-conventions.md, as infra's post-update.php knows them */
const CATEGORIES = [
	"추가",
	"수정",
	"성능 개선",
	"보안 패치",
	"내부 변화",
	"버그",
];

/** Repositories whose own block a bump copies, besides the in-house extensions docker-mediawiki lists */
const ALWAYS = ["docker-mediawiki", "caddy-mwcache", "caddy-cloudfront-ip"];
/** The in-house extensions as of 2026-12, for when extensions.json cannot be read */
const IN_HOUSE = [
	"DelayedJobQueue",
	"FediFeeds",
	"FemiwikiSkin",
	"LeastPrivilegeGroups",
	"PropertySuggesterLocalStats",
	"UnifiedExtensionForFemiwiki",
];

export type Target = {
	owner: string;
	repo: string;
	number?: number;
	head?: string;
};

/** The ```wikitext blocks of a body, leaving out the example in an HTML comment */
export const blocks = (body: string) => {
	const text = body.replace(/\r/g, "").replace(/<!--[\s\S]*?-->/g, "");
	return [...text.matchAll(/^```wikitext[ \t]*\n([\s\S]*?)^```[ \t]*$/gm)].map(
		(m) => m[1],
	);
};

/** What would read badly on the wiki, the checks of infra's post-update.php --check */
export const problems = (body: string) => {
	const found: string[] = [];
	for (const raw of blocks(body).join("\n").split("\n")) {
		const line = raw.trim();
		if (line === "" || /^=+.*=+$/.test(line) || line.startsWith("**")) continue;
		let text = line.replace(/^\*\s*/, "");
		const m = text.match(
			new RegExp(`^\\((${CATEGORIES.join("|")})\\)\\s*(.*)$`),
		);
		if (m) text = m[2];
		text = text
			.replace(/\s*\[https?:\/\/\S+(\s+#\d+)?\]$/, "")
			.replace(/\s*\([\w-]+\s+[0-9a-f]{7,40}\)$/, "")
			.replace(/\.$/, "")
			.trim();
		if (text === "" || text.startsWith("*")) {
			found.push(
				`put the change right after "*(분류) ", with no second "*": ${line}`,
			);
		} else if (!/\p{Script=Hangul}/u.test(text)) {
			found.push(`write it in Korean: ${line}`);
		} else if (/니다$/.test(text)) {
			found.push(
				`end it in a noun, such as "…기능 추가" or "…문제 수정", not "…니다": ${line}`,
			);
		}
	}
	return found;
};

/** Whether a title is one the bumps turn into a line for the wiki */
export const readerFacing = (title: string) =>
	/^(feat|fix|perf)(\([^)]*\))?!?:/.test(title);

/** Everything wrong with a pull request's note, nothing when it is fine */
export const check = (
	pr: { title: string; body: string },
	needsBlock: boolean,
) => {
	const found = problems(pr.body);
	if (needsBlock && readerFacing(pr.title) && blocks(pr.body).length === 0) {
		found.unshift(
			'add a ```wikitext block of Korean lines, "*(분류) 명사구 [PR link]" (coding-conventions.md 업데이트 노트), ' +
				"or an empty ```wikitext block when readers see nothing new; without one the bump copies the English title",
		);
	}
	return found;
};

/** The pull request a Bash command opened or edited, or nothing when it did neither */
export const fromCommand = (
	command: string,
	stdout: string,
): Target | undefined => {
	let target: Target | undefined;
	const api = command.match(
		/\bgh\s+api\b[\s\S]*?\brepos\/([\w.-]+)\/([\w.-]+)\/(pulls|issues)(?:\/(\d+))?(?=[\s'"?]|$)/,
	);
	if (api) {
		const [, owner, repo, kind, number] = api;
		const method = command
			.match(/(?:-X|--method)[\s=]+['"]?(\w+)/)?.[1]
			?.toUpperCase();
		const fields = /\s(-f|-F|--field|--raw-field|--input)[\s=]/.test(command);
		const writes = method ? method === "POST" || method === "PATCH" : fields;
		// A new issue is not a pull request; a pull request is edited through either path
		if (!writes || (kind === "issues" && !number)) return undefined;
		target = { owner, repo, number: number ? Number(number) : undefined };
	} else {
		const pr = command.match(/\bgh\s+pr\s+(create|edit)\b/);
		if (!pr) return undefined;
		const named = command.match(/(?:-R|--repo)[\s=]+['"]?([\w.-]+)\/([\w.-]+)/);
		const edited =
			pr[1] === "edit"
				? command.match(/\bgh\s+pr\s+edit\s+(\d+)/)?.[1]
				: undefined;
		target = named
			? {
					owner: named[1],
					repo: named[2],
					number: edited ? Number(edited) : undefined,
				}
			: { owner: "", repo: "", number: edited ? Number(edited) : undefined };
	}
	if (target.number === undefined) {
		const url = stdout.match(
			/github\.com\/(?:repos\/)?([\w.-]+)\/([\w.-]+)\/pulls?\/(\d+)/,
		);
		if (url) return { owner: url[1], repo: url[2], number: Number(url[3]) };
		const number =
			stdout.match(/"number"\s*:\s*(\d+)/)?.[1] ??
			stdout.trim().match(/^(\d+)$/)?.[1];
		if (number) target.number = Number(number);
		else target.head = command.match(/\bhead=['"]?([\w./-]+)/)?.[1];
	}
	return target.owner ? target : undefined;
};

const gh = (args: string[]) =>
	execFileSync("gh", ["api", ...args], {
		encoding: "utf8",
		timeout: 20_000,
		stdio: ["ignore", "pipe", "ignore"],
	});

/** femiwiki repositories whose pull requests need a block when reader-facing */
const needingBlocks = () => {
	let names = IN_HOUSE;
	try {
		const json = JSON.parse(
			gh([
				"-H",
				"Accept: application/vnd.github.raw",
				"repos/femiwiki/docker-mediawiki/contents/dockers/femiwiki-extensions/extension-installer/extensions.json",
			]),
		);
		names = Object.values<{ repository?: string; template?: string }>({
			...json["in-house"],
			...json["non-WMF"],
		}).flatMap(
			(e) =>
				(e.repository ?? e.template ?? "").match(
					/github\.com\/femiwiki\/([\w.-]+)/i,
				)?.[1] ?? [],
		);
	} catch {
		// The list above stands in
	}
	return new Set([...ALWAYS, ...names].map((n) => n.toLowerCase()));
};

const main = async () => {
	let input = "";
	for await (const chunk of process.stdin) input += chunk;
	const event = JSON.parse(input);
	const tool: string = event.tool_name ?? "";
	const toolInput = event.tool_input ?? {};
	const response = event.tool_response;
	const stdout =
		typeof response === "string" ? response : JSON.stringify(response ?? "");
	let target: Target | undefined;
	if (tool === "Bash") {
		target = fromCommand(
			String(toolInput.command ?? ""),
			String(response?.stdout ?? stdout),
		);
	} else if (
		/^mcp__github__(create|update)_pull_request$/.test(tool) &&
		toolInput.owner &&
		toolInput.repo
	) {
		const number =
			toolInput.pullNumber ??
			toolInput.pull_number ??
			stdout.match(/\/pulls?\/(\d+)/)?.[1];
		target = {
			owner: toolInput.owner,
			repo: toolInput.repo,
			number: number ? Number(number) : undefined,
		};
	}
	if (target?.owner.toLowerCase() !== "femiwiki") return;
	const path = `repos/${target.owner}/${target.repo}/pulls`;
	let pr:
		| { title: string; body: string | null; state: string; number: number }
		| undefined;
	try {
		if (target.number !== undefined) {
			pr = JSON.parse(gh([`${path}/${target.number}`]));
		} else if (target.head) {
			const head = target.head.includes(":")
				? target.head
				: `${target.owner}:${target.head}`;
			pr = JSON.parse(
				gh(["-X", "GET", path, "-f", `head=${head}`, "-f", "state=open"]),
			)[0];
		}
	} catch {
		return;
	}
	if (pr?.state !== "open") return;
	const found = check(
		{ title: pr.title, body: pr.body ?? "" },
		needingBlocks().has(target.repo.toLowerCase()),
	);
	if (found.length === 0) return;
	process.stdout.write(
		JSON.stringify({
			decision: "block",
			reason:
				`${target.owner}/${target.repo}#${pr.number} has an update note that would reach 페미위키:업데이트 wrong. ` +
				`Edit the pull request body now: ${found.join(" / ")}`,
		}),
	);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	await main();
}
