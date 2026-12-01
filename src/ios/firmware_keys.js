// Public firmware decryption parameters, normalized from The Apple Wiki JSON.
// Only the images used by the supported restore profiles are included.
// Sources (verified 2026-11-28):
// https://theapplewiki.com/wiki/Keys:BrightonMaps_10B329_(iPhone3,1)
// https://theapplewiki.com/wiki/Keys:BrightonMaps_10B329_(iPhone4,1)
// https://theapplewiki.com/wiki/Keys:Genoa_13G37_(iPhone4,1)

const FIRMWARE_KEYS = {
    "iPhone3,1/10B329": {
        "format": "v86-ios-keys",
        "version": 1,
        "device": "iPhone3,1",
        "build": "10B329",
        "images": {
            "AppleLogo": {
                "file": "applelogo@2x.s5l8930x.img3",
                "key": "ac48545272fa0c0bd806d9e9e9f3d923e650f5d114b1f9aeef4dd2da326e680c",
                "iv": "02c61d93a817034d49edb0ad1ef4e77e"
            },
            "DeviceTree": {
                "file": "DeviceTree.n90ap.img3",
                "key": "19dc906dbea48840bb32c20add34ac2ac3c2e599370b9b0964a13212dd8aa7e4",
                "iv": "4a44e07427942e3f0769cd2fb748f60e"
            },
            "Kernelcache": {
                "file": "kernelcache.release.n90",
                "key": "62c4d022a02d2c000b51705796d11661610c85f0b09f98ac0322d78a12463227",
                "iv": "8f0e033069987ea966ef21cbd57ab385"
            },
            "RestoreRamdisk": {
                "file": "048-2441-007.dmg",
                "key": "4671e53cf6d38df7082b3171eaa60d32d7097c16574386975496b66549dd65b3",
                "iv": "69317c3838ea9c0bc0af5989782dedab"
            },
            "RootFileSystem": {
                "file": "048-2748-005.dmg",
                "key": "c676166434b79cbde341e094000dfc47b3161034371b25a9054880a757d73aead553a317"
            }
        }
    },
    "iPhone4,1/10B329": {
        "format": "v86-ios-keys",
        "version": 1,
        "device": "iPhone4,1",
        "build": "10B329",
        "images": {
            "AppleLogo": {
                "file": "applelogo@2x.s5l8940x.img3",
                "key": "e7e9b79f5e6e81ff6d6bf81bf272af56e6ab0f1c691088eff2aca5b1ee31455e",
                "iv": "09678f1312084547b5bedce677e6a828"
            },
            "DeviceTree": {
                "file": "DeviceTree.n94ap.img3",
                "key": "bd500bdc2a66aba636311037b9bd2b6ab3bd7374542352225d5be0c23998dd84",
                "iv": "fabb698a3b2e845d7ad6849fbc067870"
            },
            "Kernelcache": {
                "file": "kernelcache.release.n94",
                "key": "a374109c958957200f879f7b6ef34437fbde1a9f178b7c2412755cf9a3ed2d72",
                "iv": "8a2c03ef8a0e45947780cdde01be40fb"
            },
            "RestoreRamdisk": {
                "file": "048-2516-005.dmg",
                "key": "1d8da07783a6f53efbb47657c352b305f0856697c6c824a9132ea0effe1a92a9",
                "iv": "d30fa37b6ed56715121337a5fc039801"
            },
            "RootFileSystem": {
                "file": "048-2613-005.dmg",
                "key": "d4685a3c01a0b6f762350191d98b8964d4c7af349aa84bacef828be9683514ccf44a8426"
            }
        }
    },
    "iPhone4,1/13G37": {
        "format": "v86-ios-keys",
        "version": 1,
        "device": "iPhone4,1",
        "build": "13G37",
        "images": {
            "AppleLogo": {
                "file": "applelogo@2x~iphone.s5l8940x.img3",
                "key": "2a7b686b2642abdd545e513aaa3d85c7153d2f2ec906f0b28d86c7a262ea3c11",
                "iv": "9109c04f0c0b16303574562e03b5f973"
            },
            "DeviceTree": {
                "file": "DeviceTree.n94ap.img3",
                "key": "0df08ae913ef8109fe9d7c9b69c29836dadb5d74dbfe7d5ae12c0679cac33ed5",
                "iv": "ed62c1631514e485fbd2db0b616f1d98"
            },
            "Kernelcache": {
                "file": "kernelcache.release.n94",
                "key": "a90b2e894db15c583f0146e4762f667ae5a54002e357279f2688dac0695849b7",
                "iv": "23b0d1ab552c95b2d920f3847ecff985"
            },
            "RestoreRamdisk": {
                "file": "058-49032-040.dmg",
                "key": "06d072f749625566c525fb118cb691da2121227777ce7f1244822530a590ce99",
                "iv": "0d4237e65a21e7177c40dd1f1e435f1c"
            },
            "RootFileSystem": {
                "file": "058-48374-040.dmg",
                "key": "66aa77da612711b942ff984d91d7a657c57bb3510b284c592b86d0f93587fe09884ec669"
            }
        }
    }
};

// Return a JSON string so parsing or editing one import cannot mutate the catalog.
export function firmware_keys(model, build)
{
    const keys = FIRMWARE_KEYS[model + "/" + build];
    if(!keys) throw new Error(`No bundled firmware keys for ${model} build ${build}`);
    return JSON.stringify(keys);
}
