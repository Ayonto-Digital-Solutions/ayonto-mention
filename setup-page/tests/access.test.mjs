/** Who may use the fields and who may set them up: two roles, and giving them to teams. */
import { contract } from "../mock/contract.mjs";
import { id, TEAM, UNIT } from "../mock/example.mjs";
import { dialog, expect, HOST, notice, PAGE, test, written } from "./fixture.mjs";

const [USER_ROLE, ADMIN_ROLE] = contract.roles.map(({ name }) => name);
const [USE, ADMINISTER] = ["Felder benutzen", "Felder einrichten"];
const team = (page, which) => page.locator(`#team-${which}`);
const toggle = (page, which, role) => page.locator(`#team-${which}-${role}`);
const has = (dataverse, which, name, unit) => dataverse.roles.find((role) => role.name === name && role._businessunitid_value === unit).teams.includes(which);

test("teams and people with a role are shown, access teams are not", async ({ open }) => {
  const page = await open("access");
  await expect(page.locator("#panel-access tbody tr")).toHaveCount(3);
  await expect(team(page, TEAM.a)).toContainText("Team A24 Personen");
  await expect(toggle(page, TEAM.a, "user")).toBeChecked();
  await expect(toggle(page, TEAM.a, "admin")).not.toBeChecked();
  await expect(team(page, TEAM.b)).toContainText("Team B3 Personen · Contoso Nord");
  await expect(toggle(page, TEAM.b, "admin")).toBeChecked();
  const person = page.locator(`#person-${id(1, 7)}`);
  await expect(person).toContainText("Person CPerson · Contosodirekt zugewiesen–");
  await expect(person.locator("input, button"), "people are only shown").toHaveCount(0);

  await page.locator("#access-teams").click();
  await expect(page.locator("#panel-access tbody tr")).toHaveCount(3);
  await expect(page.locator("#panel-access tbody")).toContainText("Standardteam");
  await expect(page.locator("#panel-access tbody")).not.toContainText("Zugriffsteam");
});

test("giving the user role: one question, then the copy of the team's own unit", async ({ open, dataverse }) => {
  dataverse.roles.forEach((role) => (role.teams = role.teams.filter((which) => which !== TEAM.b)));
  const page = await open("access");
  await page.locator("#access-teams").click();
  await toggle(page, TEAM.b, "user").click();
  await expect(dialog(page)).toContainText("Team B berechtigen?");
  await expect(dialog(page)).toContainText("Alle Mitglieder dürfen danach die Felder benutzen.");
  await expect(dialog(page), "who looks for it in Dataverse finds it").toContainText(`Rolle in Dataverse: ${USER_ROLE}`);
  await expect(dialog(page)).toContainText("Mitglieder des Teams: 3");
  await expect(dialog(page).getByRole("checkbox")).toHaveCount(0);
  expect(written(dataverse)).toEqual([]);
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Team B darf jetzt die Felder benutzen.");
  expect(written(dataverse)).toEqual([`POST teams(${TEAM.b})/teamroles_association/$ref`]);
  expect(has(dataverse, TEAM.b, USER_ROLE, UNIT.north)).toBe(true);
  expect(has(dataverse, TEAM.b, USER_ROLE, UNIT.root)).toBe(false);
  await expect(toggle(page, TEAM.b, "user")).toBeChecked();
});

test("the administration role takes one more yes", async ({ open, dataverse }) => {
  const page = await open("access");
  await toggle(page, TEAM.a, "admin").click();
  await expect(dialog(page)).toContainText("Alle Mitglieder schalten dann Felder für die ganze Umgebung ein und aus.");
  await expect(page.locator("#dialog-confirm")).toBeDisabled();
  await page.locator("#dialog-check").check();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Team A darf jetzt die Felder einrichten.");
  expect(has(dataverse, TEAM.a, ADMIN_ROLE, UNIT.root)).toBe(true);
});

test("with member's privilege inheritance off, nobody is told the team may use or set up the fields now", async ({ open, dataverse }) => {
  dataverse.roles.forEach((role) => (role.isinherited = 0));
  dataverse.roles.forEach((role) => (role.teams = role.teams.filter((which) => which !== TEAM.b)));
  const page = await open("access");
  await page.locator("#access-teams").click();
  await toggle(page, TEAM.b, "user").click();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Team B hat die Rolle. Eine Einstellung fehlt noch: Erst dann dürfen die Mitglieder die Felder benutzen.");
  await expect(notice(page), "and how to change it").toContainText("„Rechtevererbung des Mitglieds“");
  await expect(notice(page)).not.toContainText("darf jetzt");
  await expect(notice(page), "not the green of something that works").toHaveClass(/is-warning/);
  expect(has(dataverse, TEAM.b, USER_ROLE, UNIT.north), "the role is given all the same").toBe(true);

  await toggle(page, TEAM.a, "admin").click();
  await page.locator("#dialog-check").check();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Team A hat die Rolle. Eine Einstellung fehlt noch: Erst dann dürfen die Mitglieder die Felder einrichten.");
  await expect(notice(page)).not.toContainText("darf jetzt");

  await toggle(page, TEAM.a, "admin").click();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page), "taking it away is said as ever").toContainText("Team A darf die Felder nicht mehr einrichten.");
});

test("the default team is said to hold everybody", async ({ open }) => {
  const page = await open("access");
  await page.locator("#access-teams").click();
  await toggle(page, TEAM.everybody, "user").click();
  await expect(dialog(page)).toContainText("Das ist das Standardteam. Zu ihm gehören alle Benutzer der Einheit „Contoso“.");
});

test("taking a role away", async ({ open, dataverse }) => {
  const page = await open("access");
  await toggle(page, TEAM.a, "user").click();
  await expect(dialog(page)).toContainText("Wer nur über dieses Team Zugriff hat, verliert ihn sofort.");
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Team A darf die Felder nicht mehr benutzen.");
  expect(has(dataverse, TEAM.a, USER_ROLE, UNIT.root)).toBe(false);
  await expect(team(page, TEAM.a), "without a role it is not in this list any more").toHaveCount(0);
});

test("saying no puts the switch back", async ({ open, dataverse }) => {
  const page = await open("access");
  await toggle(page, TEAM.a, "admin").click();
  await page.keyboard.press("Escape");
  await expect(toggle(page, TEAM.a, "admin")).not.toBeChecked();
  await expect(toggle(page, TEAM.a, "admin")).toBeFocused();
  expect(written(dataverse)).toEqual([]);
});

test("the switch is drawn anew while the question is open: the focus still finds it", async ({ open: _open, page, offences: _offences }) => {
  let release = () => {};
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/teammembership_association/, async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto(`${HOST}${PAGE}#access`);
  await toggle(page, TEAM.a, "admin").click();
  await expect(dialog(page)).toBeVisible();
  release();
  await expect(team(page, TEAM.a)).toContainText("24");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(toggle(page, TEAM.a, "admin")).toBeFocused();
});

test("Dataverse refuses: the switch goes back, and the page says why", async ({ open, dataverse }) => {
  const page = await open("access");
  delete dataverse.me.privileges.prvAssignRole;
  await toggle(page, TEAM.a, "user").click();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText(`Team A: An „${USE}“ hat sich nichts geändert. Dir fehlt das Recht dafür.`);
  await expect(toggle(page, TEAM.a, "user")).toBeChecked();
});

test("the answer gets lost: the page looks at what the team has", async ({ open, dataverse }) => {
  const page = await open("access");
  dataverse.next(/^DELETE teams/, "lose");
  await toggle(page, TEAM.b, "admin").click();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Team B darf die Felder nicht mehr einrichten.");
});

test("nothing answers any more: the page says that it does not know", async ({ open, dataverse }) => {
  const page = await open("access");
  dataverse.next(/^DELETE teams/, () => dataverse.next(/teamroles_association/, "refuse", 10));
  await toggle(page, TEAM.a, "user").click();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Ob die Änderung ankam, ist nicht sicher.");
});

test("what a team has cannot be read: nothing is taken away, and nothing is said to be uncertain", async ({ open, dataverse }) => {
  const page = await open("access");
  dataverse.next(/teamroles_association/, "refuse", 10);
  await toggle(page, TEAM.a, "user").click();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Dataverse hat nicht geantwortet.");
  await expect(notice(page)).not.toContainText("nicht sicher");
  await expect(toggle(page, TEAM.a, "user")).toBeChecked();
  expect(written(dataverse)).toEqual([]);
});

test("without the right to assign roles everything is read only", async ({ open, dataverse }) => {
  delete dataverse.me.privileges.prvAssignRole;
  const page = await open("access");
  await expect(page.locator("#panel-access")).toContainText("Nur lesen. Nur wer in der Umgebung Sicherheitsrollen vergeben darf, kann Teams berechtigen.");
  await expect(page.locator("#panel-access [role=switch]:enabled")).toHaveCount(0);
});

test("a unit without its copy of a role cannot be given it", async ({ open, dataverse }) => {
  dataverse.roles = dataverse.roles.filter((role) => role.name !== ADMIN_ROLE || role._businessunitid_value !== UNIT.north);
  const page = await open("access");
  await expect(team(page, TEAM.b)).toContainText("Die Rolle fehlt in dieser Einheit.");
  await expect(toggle(page, TEAM.b, "admin")).toBeDisabled();
});

test("a role held through the copy of another unit is shown, and is taken away as well", async ({ open, dataverse }) => {
  const [root, , north] = dataverse.roles;
  root.teams = [TEAM.a, TEAM.b];
  north.teams = [TEAM.b];
  const page = await open("access");
  await toggle(page, TEAM.b, "user").click();
  await expect(dialog(page)).toContainText("Das Team hat die Rolle über 2 Unternehmenseinheiten. Alle 2 Zuweisungen werden entzogen.");
  await expect(dialog(page)).toContainText("Zurückgeben kann diese Seite nur die Rolle der eigenen Einheit „Contoso Nord“.");
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Team B darf die Felder nicht mehr benutzen.");
  expect(root.teams, "another team keeps it").toEqual([TEAM.a]);
  expect(north.teams).toEqual([]);
});

test("one copy, and it is the one of another unit: the question says that it cannot be given back", async ({ open, dataverse }) => {
  const [root, , north] = dataverse.roles;
  root.teams = [TEAM.b];
  north.teams = [];
  const page = await open("access");
  await toggle(page, TEAM.b, "user").click();
  await expect(dialog(page)).toContainText("Zurückgeben kann diese Seite nur die Rolle der eigenen Einheit „Contoso Nord“.");
  await expect(dialog(page)).not.toContainText("Zuweisungen werden entzogen");
  await page.keyboard.press("Escape");
  await toggle(page, TEAM.b, "admin").click();
  await expect(dialog(page), "the copy of the own unit can be given back").not.toContainText("Zurückgeben kann diese Seite nur");
});

test("two copies, and the second one stays: the page says what is gone and what is not", async ({ open, dataverse }) => {
  const [root, , north] = dataverse.roles;
  root.teams = [TEAM.b];
  north.teams = [TEAM.b];
  const page = await open("access");
  dataverse.next(/^DELETE teams/, () => dataverse.next(/^DELETE teams/, { status: 403, code: "0x80040220", message: "Principal user is missing prvAssignRole privilege" }));
  await toggle(page, TEAM.b, "user").click();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText(`Team B: „${USE}“ ist noch eingeschaltet. Entzogen sind 1 von 2 Zuweisungen der Rolle. Dir fehlt das Recht dafür.`);
  await expect(notice(page)).not.toContainText("nichts geändert");
  await expect(toggle(page, TEAM.b, "user")).toBeChecked();
  expect(root.teams.length + north.teams.length).toBe(1);

  await toggle(page, TEAM.b, "user").click();
  await expect(dialog(page), "the question counts what is left").not.toContainText("Zuweisungen werden entzogen");
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Team B darf die Felder nicht mehr benutzen.");
  expect([...root.teams, ...north.teams]).toEqual([]);
});

test("a role of the same name that is not the one of the solution counts for nothing", async ({ open, dataverse }) => {
  dataverse.roles.push({ ...dataverse.roles[0], roleid: id(6, 1), _parentrootroleid_value: id(6, 1), teams: [TEAM.everybody], users: [] });
  const page = await open("access");
  await expect(team(page, TEAM.a)).toBeVisible();
  await expect(team(page, TEAM.everybody)).toHaveCount(0);
});

test("members beyond the first page behind a role are read, and a count that stops is said to", async ({ open, dataverse }) => {
  dataverse.expandSize = 1;
  dataverse.roles[0].teams = [TEAM.a, TEAM.everybody];
  dataverse.teams.find(({ teamid }) => teamid === TEAM.everybody).members = 5200;
  const page = await open("access");
  await expect(toggle(page, TEAM.a, "user")).toBeChecked();
  await expect(toggle(page, TEAM.everybody, "user")).toBeChecked();
  await expect(team(page, TEAM.everybody)).toContainText("5000+");
});

test("reading again shows what was changed elsewhere", async ({ open, dataverse }) => {
  const page = await open("access");
  await expect(toggle(page, TEAM.a, "user")).toBeChecked();
  dataverse.roles[0].teams = [];
  await page.locator("#access-again").click();
  await expect(team(page, TEAM.a)).toHaveCount(0);
  expect(written(dataverse)).toEqual([]);
});

test("what cannot be read is said, and can be tried again", async ({ open, dataverse }) => {
  dataverse.denied = ["teams"];
  const page = await open("access");
  await expect(page.locator("#panel-access")).toContainText("Das ließ sich nicht lesen. Dir fehlt das Recht dafür.");
  dataverse.denied = [];
  await page.getByRole("button", { name: "Noch einmal versuchen" }).click();
  await expect(team(page, TEAM.a)).toBeVisible();
});

test("search finds teams and people, and a long list is cut with a word about it", async ({ open, dataverse }) => {
  for (let number = 100; number < 260; number += 1) {
    dataverse.teams.push({ teamid: id(3, number), name: `Weiteres ${number}`, teamtype: 0, isdefault: false, _businessunitid_value: UNIT.root, members: 1 });
  }
  const page = await open("access");
  await page.locator("#access-teams").click();
  await expect(page.locator("#panel-access tbody tr")).toHaveCount(100);
  await expect(page.locator("#panel-access")).toContainText("Es erscheinen höchstens 100 Teams und 100 Personen.");
  await page.locator("#access-search").pressSequentially("weiteres 25");
  await expect(page.locator("#panel-access tbody tr")).toHaveCount(10);
  await expect(page.locator("#access-search")).toBeFocused();
  await expect(team(page, id(3, 250))).toContainText("1 Person");
  await page.locator("#access-with-role").click();
  await page.locator("#access-search").fill("person");
  await expect(page.locator("#panel-access tbody tr")).toHaveCount(1);
});
