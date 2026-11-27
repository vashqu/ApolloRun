export function GarminHelp() {
  return (
    <details className="field-help">
      <summary>Import into Garmin Connect</summary>
      <p>
        Open the downloaded GPX in Garmin Connect on your phone. On the web,
        open Training &amp; Planning › Courses › Import. Choose Running and save
        the course.
      </p>
      <p>
        Choose Send to Device, select your paired watch, then sync. On a
        Forerunner 945, open the course from the Navigation › Courses menu.
      </p>
      <p>For a recorded activity, use Garmin Connect Web › Import Data.</p>
      <a
        href="https://support.garmin.com/en-US/?faq=wKuZXCaZRP4mWPX5aRz5h5"
        target="_blank"
        rel="noreferrer"
      >
        Garmin import guide
      </a>
    </details>
  );
}
