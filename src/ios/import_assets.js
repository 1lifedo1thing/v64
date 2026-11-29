// Paths are relative to the built import worker in build/.
export function ios_import_assets(profile)
{
    const ios9 = profile.build === "13G37";
    const helpers = "ios-install-fixtures/";
    const assets = {
        library: "ios-guest/" + (ios9 ? "13G37/" : "") + "libv86gles.dylib",
        agent: helpers + "v86-app-agent" + (ios9 ? "-ios9" : ""),
        bootstrap: helpers + "libv86appbootstrap.dylib",
        policy: helpers + "libv86install" + (ios9 ? "-ios9" : "") + ".dylib",
    };
    if(profile.machine === "s5l8940")
    {
        assets.restore = helpers + "v86-n94-restore" + (ios9 ? "-ios9" : "");
        assets.platform = helpers + "v86-n94-platform-ios" + (ios9 ? "9" : "6");
        if(ios9) assets.data = helpers + "v86-n94-data-ios9";
    }
    return assets;
}
