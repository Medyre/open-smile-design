"""Build the home illustration from the module's Natural 1 STL masters.

    blender -b -P scripts/render-home-arch.py -- /tmp/arch-passes
    python scripts/render-home-arch.py --pack /tmp/arch-passes

Packing uses Pillow and NumPy. Neither Blender nor Python is used by the app.
"""
import math
import sys
from pathlib import Path

MODULE = Path(__file__).resolve().parents[1]
RESOLUTION = 2560
# Linear RGB of the glass and the three softboxes (key, fill and rim).
PALETTES = {
    "rose": ((.152, .073, .114), (1, .76, .84), (.79, .76, 1), (.93, .66, .74)),
    "apricot": ((.174, .106, .097), (1, .83, .65), (1, .77, .68), (.78, .77, .9)),
    "lilac": ((.128, .096, .158), (.73, .80, 1), (.93, .78, .97), (.70, .79, .98)),
}


def render(directory):
    import bpy
    from mathutils import Vector

    directory.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.cycles.seed = 41
    scene.cycles.max_bounces = 8
    scene.cycles.transmission_bounces = 5
    scene.render.film_transparent = True
    scene.world = bpy.data.worlds.new("Plum studio")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes["Background"]
    background.inputs["Color"].default_value = (.23, .13, .20, 1)
    background.inputs["Strength"].default_value = .52

    material = bpy.data.materials.new("Satin glass")
    material.use_nodes = True
    tree = material.node_tree
    glass = tree.nodes["Principled BSDF"]
    for prop, value in {
        "Roughness": .36, "Transmission Weight": .30, "IOR": 1.46,
        "Coat Weight": .12, "Coat Roughness": .32,
    }.items():
        glass.inputs[prop].default_value = value
    for fdi in range(21, 28):
        bpy.ops.wm.stl_import(filepath=str(MODULE / "public/libraries/natural" / f"{fdi}.stl"))
        tooth = bpy.context.object
        tooth.data.materials.append(material)
        for face in tooth.data.polygons:
            face.use_smooth = True
        twin = tooth.copy()
        scene.collection.objects.link(twin)
        twin.scale.x = -1

    def softbox(name, position, power, width, height):
        bpy.ops.object.light_add(type="AREA", location=position)
        light = bpy.context.object
        light.name = name
        light.data.shape = "RECTANGLE"
        light.data.size = width
        light.data.size_y = height
        light.data.energy = power
        light.rotation_euler = (Vector((0, 10, 4)) - light.location).to_track_quat("-Z", "Y").to_euler()
        return light.data

    key = softbox("Large softbox", (-38, -53, -22), 48000, 46, 63)
    fill = softbox("Incisal ribbon", (38, -30, -44), 29000, 48, 10)
    softbox("Occlusal fill", (-25, 9, -64), 15000, 60, 48).color = (.82, .75, .82)
    rim = softbox("Posterior return", (0, 40, 25), 21000, 35, 28)
    az, el = math.radians(12), math.radians(-39)
    eye = Vector((math.sin(az)*math.cos(el), -math.cos(az)*math.cos(el), math.sin(el)))
    orientation = (-eye).to_track_quat("-Z", "Y")
    span = 51
    target = orientation @ Vector((-.08*span, -.06*span, 0))
    bpy.ops.object.camera_add(location=target + 110*eye)
    camera = bpy.context.object
    camera.rotation_euler = orientation.to_euler()
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = span
    scene.camera = camera
    scene.render.resolution_x = scene.render.resolution_y = RESOLUTION
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "16"
    for tone, (base, k, f, r) in PALETTES.items():
        glass.inputs["Base Color"].default_value = (*base, 1)
        key.color, fill.color, rim.color = k, f, r
        scene.render.filepath = str(directory / f"{tone}.png")
        bpy.ops.render.render(write_still=True)

    # One matte for all exposures; normalized Z follows each individual crown.
    coords = tree.nodes.new("ShaderNodeTexCoord")
    xyz = tree.nodes.new("ShaderNodeSeparateXYZ")
    fade = tree.nodes.new("ShaderNodeMapRange")
    fade.interpolation_type = "SMOOTHERSTEP"
    for name, value in [("From Min", .46), ("From Max", .96), ("To Min", 1), ("To Max", 0)]:
        fade.inputs[name].default_value = value
    emission = tree.nodes.new("ShaderNodeEmission")
    tree.links.new(coords.outputs["Generated"], xyz.inputs[0])
    tree.links.new(xyz.outputs["Z"], fade.inputs[0])
    tree.links.new(fade.outputs[0], emission.inputs["Color"])
    tree.links.new(emission.outputs[0], tree.nodes["Material Output"].inputs["Surface"])
    scene.view_settings.view_transform = "Raw"
    scene.cycles.samples = 10
    scene.cycles.use_denoising = False
    scene.render.filepath = str(directory / "cervical.png")
    bpy.ops.render.render(write_still=True)


def pack(directory):
    import numpy as np
    from PIL import Image, ImageFilter

    output = MODULE / "public/studio-glass"
    output.mkdir(exist_ok=True)
    matte = np.asarray(Image.open(directory / "cervical.png").convert("RGBA"), dtype=np.float32) / 255
    alpha = np.rint(matte[:, :, 0] * matte[:, :, 3] * 255).astype("uint8")
    for tone in PALETTES:
        rgb = Image.open(directory / f"{tone}.png").convert("RGBA")
        rgb.putalpha(Image.fromarray(alpha))
        premultiplied = rgb.convert("RGBa")
        phase = np.clip((np.arange(rgb.height) / (rgb.height - 1) - .54) / .3, 0, 1)
        phase = phase * phase * (3 - 2 * phase)
        weights = Image.fromarray(np.repeat((phase * 255).astype("uint8")[:, None], rgb.width, axis=1))
        art = Image.composite(premultiplied.filter(ImageFilter.GaussianBlur(2.4)), premultiplied, weights).convert("RGBA")
        for width in [800, 1536, 2560]:
            art.resize((width, width), Image.Resampling.LANCZOS).save(
                output / f"{tone}-{width}.webp", quality=93, method=6,
            )


if __name__ == "__main__":
    if "--pack" in sys.argv:
        pack(Path(sys.argv[sys.argv.index("--pack") + 1]).resolve())
    else:
        render(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
