package files

import "os"

func (l *Local) privateRoot() bool {
	if l.root == nil {
		return false
	}
	opened, err := l.root.Stat(".")
	if err != nil {
		return false
	}
	current, err := os.Lstat(l.root.Name())
	return err == nil && current.IsDir() && current.Mode().Perm() == 0700 && os.SameFile(current, opened)
}

func (l *Local) stable(stage string, info os.FileInfo, size int64) bool {
	if !l.privateRoot() {
		return false
	}
	name, err := l.root.Lstat(stage)
	return err == nil && privateObject(name) && name.Size() == size && os.SameFile(info, name)
}

func privateObject(info os.FileInfo) bool {
	return info.Mode().IsRegular() && info.Mode().Perm()&0077 == 0 && singleLink(info)
}
