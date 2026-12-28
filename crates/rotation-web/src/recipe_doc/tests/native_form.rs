use super::*;

#[test]
fn native_form_requires_whole_recipe_opt_in_and_a_permanent_url() {
    for confirmation in [true, false] {
        let mut doc = parse(&document()).expect("valid");
        doc.change_password =
            ChangePasswordRecipe::standard_form(format!("{ORIGIN}/change"), confirmation);
        doc.validate().expect("native form");
        let mut mixed = doc.clone();
        mixed.change_password.submit_selector = "#other".into();
        assert!(mixed.validate().is_err());
        let mut current = doc.clone();
        current.change_password.current_password_selector = Some(STANDARD_FORM.into());
        assert!(current.validate().is_err());
        doc.change_password.change_url.push_str("?ticket=temporary");
        assert!(doc.validate().is_err());
    }
}
