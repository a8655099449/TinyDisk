# -*- coding: utf-8 -*-
import os

application = defines.get('app', 'TinyDisk.app')
readme_file = defines.get('readme', '')
background_file = defines.get('background', '')

app_name = os.path.basename(application)
files = [application]
if readme_file and os.path.exists(readme_file):
    files.append(readme_file)

symlinks = {'Applications': '/Applications'}

badge_icon_path = os.path.join('src-tauri', 'icons', 'icon.icns')
if os.path.exists(badge_icon_path):
    badge_icon = badge_icon_path

format = 'UDZO'
compression_level = 9

window_rect = ((200, 120), (640, 400))
default_view = 'icon-view'
show_icon_preview = False
include_icon_view_settings = 'auto'
include_list_view_settings = 'auto'

arrange_by = None
grid_offset = (0, 0)
grid_spacing = 100
scroll_position = (0, 0)
label_pos = 'bottom'
text_size = 13
icon_size = 96

icon_locations = {
    app_name: (175, 195),
    'Applications': (465, 195),
}

if readme_file and os.path.exists(readme_file):
    icon_locations[os.path.basename(readme_file)] = (320, 325)

if background_file and os.path.exists(background_file):
    background = background_file
else:
    background = '#f5f7fb'

show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
sidebar_width = 180
