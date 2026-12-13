import assert from "node:assert/strict";
import { test } from "node:test";
import { check, fromCommand, problems } from "./update-note.mts";

const block = (...lines: string[]) =>
	["```wikitext", ...lines, "```"].join("\n");
const link = "[https://github.com/femiwiki/FemiwikiSkin/pull/1283]";

test("a Korean line passes", () => {
	assert.deepEqual(
		problems(
			block(
				`*(수정) 휴대전화에서 업로드 양식이 화면 밖으로 잘리던 문제 수정 ${link}`,
			),
		),
		[],
	);
});

test("an English line under a type heading is caught", () => {
	const found = problems(
		block(
			"===fix===",
			"",
			`*stack table form labels above their fields on phones ${link}`,
		),
	);
	assert.equal(found.length, 1);
	assert.match(found[0], /^write it in Korean/);
});

test("합니다체 and a second star are caught", () => {
	const found = problems(
		block(
			`*(추가) 버튼을 추가했습니다 ${link}`,
			`** ${link}`,
			`* *(수정) 문제 수정 ${link}`,
		),
	);
	assert.equal(found.length, 2);
	assert.match(found[0], /니다/);
	assert.match(found[1], /second "\*"/);
});

test("the example in a comment is not checked", () => {
	assert.deepEqual(
		problems(`<!--\n${block("*(추가) English example [https://x]")}\n-->`),
		[],
	);
});

test("a reader-facing PR in a bumped repository needs a block", () => {
	assert.equal(
		check({ title: "fix: stack labels", body: "No note" }, true).length,
		1,
	);
	assert.deepEqual(
		check({ title: "fix: stack labels", body: block() }, true),
		[],
	);
	assert.deepEqual(check({ title: "ci: bump workflows", body: "" }, true), []);
	assert.deepEqual(check({ title: "fix: stack labels", body: "" }, false), []);
});

test("gh api creating a pull request names it from its output", () => {
	assert.deepEqual(
		fromCommand(
			"gh api repos/femiwiki/FemiwikiSkin/pulls -f title='fix: x' -f head=claude/a -F body=@b.md --jq .html_url",
			"https://github.com/femiwiki/FemiwikiSkin/pull/1283\n",
		),
		{ owner: "femiwiki", repo: "FemiwikiSkin", number: 1283 },
	);
});

test("gh api creating a pull request silently falls back to its head", () => {
	assert.deepEqual(
		fromCommand(
			"gh api repos/femiwiki/infra/pulls -f head=claude/b -f base=main --silent",
			"",
		),
		{
			owner: "femiwiki",
			repo: "infra",
			number: undefined,
			head: "claude/b",
		},
	);
});

test("editing a body through pulls or issues counts, reading does not", () => {
	assert.deepEqual(
		fromCommand(
			"gh api -X PATCH repos/femiwiki/infra/pulls/1793 -F body=@b.md",
			"{}",
		),
		{
			owner: "femiwiki",
			repo: "infra",
			number: 1793,
		},
	);
	assert.equal(
		fromCommand("gh api repos/femiwiki/infra/pulls/1793 --jq .body", ""),
		undefined,
	);
	assert.equal(
		fromCommand("gh api repos/femiwiki/infra/issues -f title=x", ""),
		undefined,
	);
	assert.equal(
		fromCommand(
			"gh api repos/femiwiki/infra/pulls/1793/requested_reviewers -f 'reviewers[]=a'",
			"",
		),
		undefined,
	);
});

test("gh pr create is read from the URL it prints", () => {
	assert.deepEqual(
		fromCommand(
			"gh pr create --fill",
			"https://github.com/femiwiki/fedifeeds/pull/9\n",
		),
		{
			owner: "femiwiki",
			repo: "fedifeeds",
			number: 9,
		},
	);
});
