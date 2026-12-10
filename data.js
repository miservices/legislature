/*
 * Michigan Legislature data. This is the one place to edit people and committee rosters.
 * Every page (roster, profiles, committees) is built from this file.
 *
 * Rules the pages check for you (warnings show in the browser console):
 *  - 16 legislators
 *  - each of the 4 standing committees has exactly 8 members
 *  - every legislator sits on exactly 2 standing committees
 *  - each special committee (voluntary) has at least 3 members
 *  - every chair and vice chair is a member of that committee
 *
 * EDIT: replace the placeholder names, dates and (optionally) add a photo URL and a bio.
 * Committee jurisdiction text below is a draft: change it to match your rules.
 */
window.LEG = {
  session: "1st Legislature · 2026 Regular Session",

  clerk: { name: "Clerk Name", since: "2026-01-01", photo: "" },

  /* office: "Speaker" | "Deputy Speaker" | "Speaker Pro Tempore" | "" (regular legislator)
     since: start-of-service date, YYYY-MM-DD */
  legislators: [
    { id: "l01", name: "Legislator 01", office: "Speaker",             since: "2026-01-01", photo: "", bio: "" },
    { id: "l02", name: "Legislator 02", office: "Deputy Speaker",      since: "2026-01-01", photo: "", bio: "" },
    { id: "l03", name: "Legislator 03", office: "Speaker Pro Tempore", since: "2026-01-01", photo: "", bio: "" },
    { id: "l04", name: "Legislator 04", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l05", name: "Legislator 05", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l06", name: "Legislator 06", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l07", name: "Legislator 07", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l08", name: "Legislator 08", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l09", name: "Legislator 09", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l10", name: "Legislator 10", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l11", name: "Legislator 11", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l12", name: "Legislator 12", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l13", name: "Legislator 13", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l14", name: "Legislator 14", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l15", name: "Legislator 15", office: "", since: "2026-01-01", photo: "", bio: "" },
    { id: "l16", name: "Legislator 16", office: "", since: "2026-01-01", photo: "", bio: "" }
  ],

  /* slug = the folder name of the committee page: https://legislature.migovt.org/committees/<slug>/
     type: "standing" | "special" */
  committees: [
    {
      slug: "judiciary", name: "Judiciary", short: "Judiciary", type: "standing",
      summary: "Considers bills about the courts, court procedure and criminal law.",
      areas: [
        "The Michigan Courts and the Revised Judicature Act",
        "The penal code, criminal offenses and penalties",
        "Civil and criminal procedure",
        "Court personnel and judicial administration",
        "The statutory duties of the Attorney General and prosecutors"
      ],
      chair: "l02", vice: "l05",
      members: ["l01","l02","l03","l04","l05","l06","l07","l08"]
    },
    {
      slug: "government-operations", name: "Government Operations", short: "Gov. Operations", type: "standing",
      summary: "Considers bills about how state government is organized and run.",
      areas: [
        "Organization of state departments and agencies",
        "Executive orders and executive reorganization orders",
        "The Secretary of State: licensing, registration and elections",
        "State employment and public records",
        "Relations with local governments and counties"
      ],
      chair: "l10", vice: "l13",
      members: ["l09","l10","l11","l12","l13","l14","l15","l16"]
    },
    {
      slug: "oversight-ethics", name: "Oversight and Ethics", short: "Oversight & Ethics", type: "standing",
      summary: "Holds government accountable and keeps public servants to a standard.",
      areas: [
        "Conduct and ethics of legislators and state officers",
        "Conflicts of interest and financial disclosure",
        "Oversight of how state agencies perform",
        "Investigations and public complaints about government",
        "Transparency and open meetings"
      ],
      chair: "l03", vice: "l11",
      members: ["l01","l02","l03","l04","l09","l10","l11","l12"]
    },
    {
      slug: "public-safety-state-security", name: "Public Safety and State Security", short: "Public Safety", type: "standing",
      summary: "Considers bills about policing, corrections, the Guard and emergencies.",
      areas: [
        "The Michigan State Police",
        "Corrections, jails and prisons",
        "The Michigan National Guard",
        "Law enforcement standards and training (MCOLES)",
        "Emergency management, fire and homeland security"
      ],
      chair: "l07", vice: "l15",
      members: ["l05","l06","l07","l08","l13","l14","l15","l16"]
    },
    {
      slug: "appropriations", name: "Appropriations", short: "Appropriations", type: "special",
      summary: "A voluntary special committee that reviews bills that spend or raise state money.",
      areas: [
        "The state budget and spending bills",
        "Taxes, fees and revenue",
        "The Treasury and state finances",
        "Funding requests from departments and agencies"
      ],
      chair: "l01", vice: "l09",
      members: ["l01","l02","l05","l09","l13"]
    },
    {
      slug: "administrative-rules", name: "Administrative Rules", short: "Admin. Rules", type: "special",
      summary: "A voluntary special committee that reviews the rules state agencies adopt.",
      areas: [
        "Review of rules proposed by state agencies",
        "The Michigan Administrative Code",
        "Whether a rule matches the law that authorizes it",
        "Requests to suspend or rescind a rule"
      ],
      chair: "l11", vice: "l03",
      members: ["l03","l07","l11","l15"]
    }
  ]
};