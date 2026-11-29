use objc2::{
    define_class, msg_send, rc::Retained, sel, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{NSControlStateValueOn, NSMenu, NSMenuItem, NSView};
use objc2_foundation::{NSObject, NSPoint, NSString};
use serde::Deserialize;
use std::cell::Cell;
use tauri::WebviewWindow;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DropdownItem {
    id: String,
    text: String,
    disabled: bool,
    checked: Option<bool>,
    separator: Option<bool>,
    sub_menu: Option<Vec<DropdownItem>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "LonaNoteDropdownTarget"]
    #[thread_kind = MainThreadOnly]
    #[ivars = Cell<Option<usize>>]
    struct DropdownTarget;

    impl DropdownTarget {
        #[unsafe(method(selectDropdownItem:))]
        fn select_item(&self, item: &NSMenuItem) {
            self.ivars().set(Some(item.tag() as usize));
        }
    }
);

impl DropdownTarget {
    fn new(main_thread: MainThreadMarker) -> Retained<Self> {
        let target = main_thread.alloc().set_ivars(Cell::new(None));
        unsafe { msg_send![super(target), init] }
    }
}

fn build_menu(
    main_thread: MainThreadMarker,
    title: &NSString,
    items: Vec<DropdownItem>,
    target: &DropdownTarget,
    actions: &mut Vec<String>,
) -> Retained<NSMenu> {
    let menu = NSMenu::initWithTitle(main_thread.alloc(), title);
    menu.setAutoenablesItems(false);
    for item in items {
        if item.separator == Some(true) {
            menu.addItem(&NSMenuItem::separatorItem(main_thread));
            continue;
        }
        let title = NSString::from_str(&item.text);
        let native_item = NSMenuItem::new(main_thread);
        native_item.setTitle(&title);
        native_item.setEnabled(!item.disabled);
        if item.checked == Some(true) {
            native_item.setState(NSControlStateValueOn);
        }
        if let Some(children) = item.sub_menu {
            let submenu = build_menu(main_thread, &title, children, target, actions);
            native_item.setSubmenu(Some(&submenu));
        } else {
            native_item.setTag(actions.len() as isize);
            actions.push(item.id);
            unsafe {
                native_item.setTarget(Some(target));
                native_item.setAction(Some(sel!(selectDropdownItem:)));
            }
        }
        menu.addItem(&native_item);
    }
    menu
}

#[tauri::command]
pub(crate) async fn show_macos_aligned_dropdown(
    window: WebviewWindow,
    items: Vec<DropdownItem>,
    x: f64,
    y: f64,
    device_pixel_ratio: f64,
) -> Result<Option<String>, String> {
    if !x.is_finite()
        || !y.is_finite()
        || !device_pixel_ratio.is_finite()
        || device_pixel_ratio <= 0.0
    {
        return Err("无效的菜单锚点".into());
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let menu_window = window.clone();
    window
        .run_on_main_thread(move || {
            let result = (|| {
                let main_thread = MainThreadMarker::new().ok_or("菜单必须在主线程显示")?;
                let view = menu_window.ns_view().map_err(|error| error.to_string())?;
                let view = unsafe { view.cast::<NSView>().as_ref() }.ok_or("菜单所在视图不可用")?;
                let scale = view
                    .window()
                    .ok_or("菜单所在窗口不可用")?
                    .backingScaleFactor();
                let zoom = device_pixel_ratio / scale;
                let target = DropdownTarget::new(main_thread);
                let mut actions = Vec::new();
                let menu = build_menu(main_thread, &NSString::new(), items, &target, &mut actions);
                let bounds = view.bounds();
                let point_x = bounds.origin.x + x * zoom - menu.size().width;
                let point_y = if view.isFlipped() {
                    y * zoom
                } else {
                    bounds.size.height - y * zoom
                };
                menu.popUpMenuPositioningItem_atLocation_inView(
                    None,
                    NSPoint::new(point_x, bounds.origin.y + point_y),
                    Some(view),
                );
                Ok(target
                    .ivars()
                    .get()
                    .and_then(|index| actions.into_iter().nth(index)))
            })();
            let _ = sender.send(result);
        })
        .map_err(|error| error.to_string())?;
    receiver.await.map_err(|error| error.to_string())?
}
