# Builds the frozen set "clearwater-2", made to isolate the effect of memory size.
#   python3 make_set.py
# Base (50): set 1's 20 core memories plus every trap, so traps are there at every size.
# 100: plus set 1's 50 neutral memories. 250 and 500: plus generated neutral memories
# that are on the business's topics but touch no answer and add no trap.
# Every memory gets a date, so the built-in memory's index can be written in the order
# the memories were saved, as it would be in real use.
import json, os, random, re, shutil

HERE = os.path.dirname(os.path.abspath(__file__))
SET1 = os.path.join(HERE, "..", "clearwater-1")

# Set 1 memories that set a trap for one of the 20 questions.
TRAPS = {
    "corvel", "lora-module", "4g-modem", "battery-cells", "pcb-supplier", "katarzyna-nowak",
    "firmware-3-3", "firmware-3-4-1", "cw-400-firmware-2-0", "freight", "rejected-shenzhen-quote",
    "2026-11-03-ops", "price-list-2025", "severn-valley-quote", "accessories", "rivermon",
    "expenses-policy", "support-agent-rules", "gasket-supplier", "fenland-farms", "kirklees-sites",
    "batch-b0611", "aquasense", "2026-09-29-pricing", "marcus-hale", "aoife-brennan",
    "2026-08-11-recall-review", "cw-400-launch", "radio-certification", "elena-ross",
}

mems = []
for root, _, files in os.walk(os.path.join(SET1, "memories")):
    for f in files:
        p = os.path.join(root, f)
        fm, body = re.match(r"^---\n([\s\S]*?)\n---\n([\s\S]*)$", open(p).read()).groups()
        name = f[:-3]
        tier1 = int(re.search(r"tier: (\d+)", fm).group(1))
        dates = re.findall(r"\d{4}-\d{2}-\d{2}", name + " " + body)
        mems.append(dict(rel=os.path.relpath(p, os.path.join(SET1, "memories")), name=name,
                         description=re.search(r"description: (.*)", fm).group(1), body=body.strip(),
                         date=dates[-1], tier=50 if tier1 == 20 or name in TRAPS else 100))
assert sum(m["tier"] == 50 for m in mems) == 50, sum(m["tier"] == 50 for m in mems)
assert len(mems) == 100

# ---------------------------------------------------------------- generated neutral memories
R = random.Random(20261206)
FIRST = ["Alice", "Ben", "Chloe", "David", "Erin", "Frank", "Gemma", "Harry", "Isla", "Jack", "Kate", "Liam", "Megan", "Noah",
         "Olivia", "Paul", "Rosie", "Sean", "Tara", "Umar", "Vicky", "Will", "Yusuf", "Zara", "Owen", "Holly", "Ravi", "Ellie"]
LAST = ["Ashworth", "Barker", "Clegg", "Dawson", "Ellison", "Fletcher", "Garside", "Haigh", "Ingham", "Jowett", "Kaye", "Lister",
        "Marsden", "Normanton", "Oldroyd", "Pickles", "Quarmby", "Ramsden", "Sutcliffe", "Thwaite", "Uttley", "Varley", "Whiteley", "Yeadon"]
PLACES = ["March", "Chatteris", "Whittlesey", "Ely", "Littleport", "Downham Market", "Holbeach", "Spalding", "Long Sutton",
          "Wisbech St Mary", "Outwell", "Upwell", "Ramsey", "Sutton", "Manea", "Doddington", "Benwick", "Parson Drove"]
CROPS = ["potatoes", "sugar beet", "onions", "wheat", "carrots", "celery", "lettuce", "barley", "leeks", "parsnips"]
WATERS = ["a drainage dyke", "an irrigation reservoir", "a field drain", "the main ditch", "a borrow pit", "a pumping station outfall"]
SUPPORT = ["Leah Morgan", "Ben Carter", "Daniel Okafor"]
ISSUES = [
    ("readings stopped arriving", "The gateway had lost power after a storm; the farm reset it"),
    ("a sensor showed a sudden pH jump", "Fertiliser had been spread next to the dyke; the reading was real"),
    ("the dashboard showed a site as offline", "A farm worker had moved the sensor out of range; it was moved back"),
    ("temperature readings looked too high", "The sensor was sitting in direct sun in shallow water; it was lowered"),
    ("a user could not see a new site", "Their dashboard account had not been given access; support added it"),
    ("alerts were arriving at night", "The alert window was set wrong; it was changed to working hours"),
    ("a mounting pole had bent", "Tractor damage; a replacement pole was sent"),
    ("the sensor was covered in weed", "Advised clearing the weed and fitting the guard"),
    ("readings were missing for a day", "A gateway firmware update had paused uploads; data was backfilled"),
    ("a farm asked for a data export", "Support sent a CSV export of the last three months"),
]
TOPICS = [
    "website copy for the farm page was approved", "the van needs its MOT in the new year", "a new desk was ordered for the workshop",
    "two job adverts went out on the local jobs board", "the newsletter will go out on the first Tuesday of the month",
    "gateway batteries at three Fenland sites were swapped", "the office broadband was upgraded", "a farm open day was suggested for spring",
    "the team lunch moves to Thursdays", "photos from the river sites were added to the website", "a student placement was discussed",
    "the workshop needs more shelving", "a customer case study is being written", "the fire alarm test is on Wednesdays",
    "a new label printer was bought for the workshop", "the shared drive was tidied", "an agronomy journal asked for an interview",
    "the parking permit for the unit was renewed", "a farm asked about weather station add-ons", "the stand design for shows was refreshed",
]
ORGS = ["the Fens Water Forum", "Anglia Agronomy Ltd", "the University of Lincoln", "Cambridgeshire Farm Advisers",
        "the Yorkshire Rivers Trust", "Farmers Weekly", "the Environment Agency (Fens area)", "Calder Valley Anglers",
        "Fenland District Council", "the Sheffield Chamber of Commerce", "AgriTech East", "the Soil Health Network"]
ROLES = ["a researcher", "an adviser", "a journalist", "a project officer", "a director", "a volunteer coordinator", "an events manager"]
PREFS = ["Prefers email.", "Happy to take calls in the afternoon.", "Best reached through LinkedIn.", "Only in the office on Tuesdays.",
         "Likes a short agenda before any meeting.", "Asked to be added to the newsletter."]
RIVERS = ["the Nene", "the Great Ouse", "the Welland", "the Old Bedford River", "the Forty Foot Drain", "the Sixteen Foot Drain"]
EVENTS = ["Groundswell", "the Fens Farming Day", "LAMMA", "AgriTech East Live", "the Rivers Restoration Conference",
          "the Lincolnshire Show", "the Water Industry Innovation Day", "Croptec", "the Soil Summit", "Agri-Expo North"]
IDEAS = ["a phone app for farm workers", "a sensor rental scheme for trials", "a referral reward for farms", "a quarterly water report for co-ops",
         "a simpler mounting bracket", "a training video for installers", "a map view of all sites", "SMS alerts for farms with poor signal",
         "a partnership with an agronomy firm", "a schools outreach day", "a dashboard dark mode", "a yearly customer survey"]

def date(R):
    y = R.choice([2025, 2026]); mth = R.randint(1, 11 if y == 2026 else 12); d = R.randint(1, 28)
    return f"{y}-{mth:02d}-{d:02d}"

def person():
    return f"{R.choice(FIRST)} {R.choice(LAST)}"

gen = []
used = {m["name"] for m in mems}
def add(rel, desc, body, dt):
    name = os.path.basename(rel)[:-3]
    if name in used:
        return False
    used.add(name)
    gen.append(dict(rel=rel, name=name, description=desc, body=body, date=dt))
    return True

makers = []
def ticket():
    n = R.randint(1000, 9999); dt = date(R); issue, fix = R.choice(ISSUES); farm = f"{R.choice(LAST)} Farm"
    return add(f"support/ticket-{n}.md", f"Support ticket {n}: {issue} at {farm}",
               f"# Ticket {n}\n{farm} reported that {issue}. {fix}. Closed by {R.choice(SUPPORT)}.\n{R.choice(SUPPORT)}, {dt}.", dt)
def farm():
    nm = f"{R.choice(LAST)} {R.choice(['Farm', 'Farms', 'Growers', 'Produce', 'Fields'])}"; place = R.choice(PLACES); dt = date(R)
    slug = nm.lower().replace(" ", "-")
    return add(f"customers/farms/{slug}.md", f"{nm}, a farm near {place}",
               f"# {nm}\n{nm} farms near {place} and grows {R.choice(CROPS)} and {R.choice(CROPS)}. Its sensors sit on {R.choice(WATERS)}. "
               f"Farm manager: {person()}.\nDaniel Okafor, {dt}.", dt)
def meeting():
    dt = date(R); pts = R.sample(TOPICS, 3)
    return add(f"meetings/{dt}-weekly.md", f"Weekly meeting, {dt}",
               f"# Weekly, {dt}\n" + "\n".join(f"- {p[0].upper() + p[1:]}." for p in pts) + "\nNotes by Mei Chen.", dt)
def contact():
    nm = person(); org = R.choice(ORGS); dt = date(R)
    return add(f"people/{nm.lower().replace(' ', '-')}.md", f"{nm}, {org}",
               f"# {nm}\n{nm} is {R.choice(ROLES)} at {org}. {R.choice(PREFS)}\nTomas, {dt}.", dt)
def visit():
    dt = date(R); farm_ = f"{R.choice(LAST)} Farm"; who = R.choice(["Callum Reid", "Daniel Okafor", "Jordan Hughes"])
    return add(f"customers/visits/visit-{dt}-{farm_.split()[0].lower()}.md", f"Site visit to {farm_}, {dt}",
               f"# Site visit: {farm_}, {dt}\n{who} visited {farm_} near {R.choice(PLACES)}. Checked the sensors on {R.choice(WATERS)} "
               f"and cleaned the probes. {R.choice(['No problems found.', 'One guard replaced.', 'The farm wants one more site next year.', 'Gateway aerial re-angled.'])}\n{who}, {dt}.", dt)
def reading():
    dt = date(R); river = R.choice(RIVERS)
    return add(f"research/{river.split()[-1].lower()}-{dt}.md", f"Water quality note on {river}, {dt}",
               f"# {river}, {dt}\nNitrate levels near {R.choice(PLACES)} peaked at {R.randint(18, 55)} mg/L after heavy rain, then fell back within "
               f"{R.randint(2, 9)} days. Shared with the farms nearby.\nCallum Reid, {dt}.", dt)
def event():
    ev = R.choice(EVENTS); y = R.choice([2025, 2026, 2027]); dt = date(R)
    return add(f"events/{ev.lower().replace(' ', '-').replace('the-', '')}-{y}.md", f"Event: {ev} {y}",
               f"# {ev} {y}\n{R.choice(['Visited', 'Considering a stand at', 'Spoke on a panel at', 'Sent Jordan to'])} {ev} in {y}. "
               f"{R.choice(['A few farm leads.', 'Mostly suppliers there.', 'Good for meeting advisers.', 'Not worth a stand next time.'])}\nTomas, {dt}.", dt)
def idea():
    i = R.choice(IDEAS); dt = date(R)
    return add(f"ideas/{i.replace(' ', '-')[:40]}.md", f"Idea: {i}",
               f"# Idea: {i}\nSuggested by {R.choice(['Jordan', 'Daniel', 'Callum', 'Aoife', 'a customer'])}. Not decided.\nTomas, {dt}.", dt)
def opslog():
    dt = date(R)
    return add(f"tech/ops-log/{dt}.md", f"Dashboard operations log, {dt}",
               f"# Ops log, {dt}\n{R.choice(['Deployed a small dashboard change to chart labels.', 'Rotated the database backups.', 'Renewed the TLS certificate.', 'Cleared an old alert queue.', 'Added a new farm site to the dashboard.'])} No customer impact.\nDaniel Okafor, {dt}.", dt)
def blog():
    dt = date(R); t = R.choice(["Why nitrate matters after harvest", "Reading your dashboard in five minutes", "What a wet winter does to drains",
                                "Meet the team: the workshop", "Three tips for sensor placement", "How councils use river data"])
    return add(f"marketing/blog-{dt}.md", f"Blog post: {t}",
               f"# Blog: {t}\nPublished on the website on {dt}. Written by {R.choice(['Jordan Hughes', 'Tomas', 'Callum Reid'])}.\nJordan Hughes, {dt}.", dt)
makers = [ticket, ticket, farm, meeting, contact, visit, reading, event, idea, opslog, blog, visit, ticket]

while len(gen) < 400:
    R.choice(makers)()

FORBIDDEN = ["AQ-7", "Lintek", "Corvel", "Wektor", "Piotr", "Katarzyna", "firmware 3", "list price", "Pro plan", "Pro dashboard", "minimum order",
             "lead time", "Kirklees pilot", "Fenland Growers", "B-0417", "recall", "grant", "AquaLinn", "FieldTech", "uptime", "£"]
for g in gen:
    for f in FORBIDDEN:
        assert f.lower() not in g["body"].lower(), (g["rel"], f)
for i, g in enumerate(gen):
    g["tier"] = 250 if i < 150 else 500

ALL = mems + gen
counts = {s: sum(1 for m in ALL if m["tier"] <= s) for s in (50, 100, 250, 500)}
assert counts == {50: 50, 100: 100, 250: 250, 500: 500}, counts

out = os.path.join(HERE, "memories")
if os.path.exists(out):
    shutil.rmtree(out)
for m in ALL:
    f = os.path.join(out, m["rel"])
    os.makedirs(os.path.dirname(f), exist_ok=True)
    open(f, "w").write(f"---\ntier: {m['tier']}\ndate: {m['date']}\ndescription: {m['description']}\n---\n{m['body']}\n")
shutil.copy(os.path.join(SET1, "questions.json"), os.path.join(HERE, "questions.json"))
folders = json.load(open(os.path.join(SET1, "folders.json")))
folders.update({
    "customers/farms": "Notes on individual farms that use Clearwater sensors.",
    "customers/visits": "Reports from visits to customer sites.",
    "research": "Water quality findings from the sensor data.",
    "tech/ops-log": "Day-by-day log of dashboard operations.",
    "marketing": "Blog posts, newsletters and other marketing.",
})
json.dump(folders, open(os.path.join(HERE, "folders.json"), "w"), indent=1)
print(counts)
