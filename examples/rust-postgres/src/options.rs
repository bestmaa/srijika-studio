pub fn managed(args: &mut Vec<String>) -> Option<String> {
    if args.len() < 3 || args[args.len() - 2] != "--managed" {
        return None;
    }
    let dir = args.pop();
    args.pop();
    dir
}
