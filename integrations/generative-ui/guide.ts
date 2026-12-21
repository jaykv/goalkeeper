/** Apart from a2ui.ts, which every page loads: this needs the catalog, and only the server says it. */
import { OWN } from './a2ui.ts';
import { components as ownComponents } from './catalog.ts';

/** Tells agents what they may use, in the words of `render_a2ui`. */
export const a2uiGuide = () => {
  const own = OWN.map(name => `${name}{${Object.keys(ownComponents[name].props.shape).join(', ')}}`).join(', ');
  return [
    'Components are a flat list; each has a unique "id" and "component", its props beside them, and the top one has id "root". Point at others by id: "children": ["a","b"] or "child": "a".',
    'Text{text, variant?: h1-h5|caption|body}, Row/Column{children, justify?, align?}, List{children, direction?}, Card{child}, Tabs{tabs:[{title,child}]}, Modal{trigger, content}, Divider, Icon{name}, Image{url, description?},',
    'Button{child, action:{event:{name, context?}}, variant?: primary|borderless, checks?}, TextField{label, value, variant?: shortText|longText|number|obscured, placeholder?, checks?}, CheckBox{label, value}, ChoicePicker{label?, options:[{label,value}], value, variant?: mutuallyExclusive|multipleSelection}, Slider{label, value, min, max}, DateTimeInput{value, enableDate, enableTime},',
    `and for figures: ${own}.`,
    'Bind to data with {"path": "/form/name"}: what the person types is written there, and a button\'s context sends it back. Repeat with "children": {"componentId": "row", "path": "/items"}; inside, paths are relative to the item.',
    'checks: [{"condition": {"call": "required", "args": {"value": {"path": "/form/name"}}}, "message": "..."}] keeps a button off until they pass (required, email, regex, length, numeric).',
    'A press comes back to you as a message that starts "A2UI user action:".',
  ].join('\n');
};
