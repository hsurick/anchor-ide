import os


class Broken:
    def __repr__(self):
        raise RuntimeError("no repr for you")


def save(path, text):
    with open(path, "w") as f:
        f.write(text)
    print("saved", len(text))
    return os.path.getsize(path)


def home_name():
    return os.environ.get("USER_NAME", "nobody").title()


def depth(n):
    return 0 if n == 0 else 1 + depth(n - 1)


def wrap(x):
    b = Broken()
    return [x, b]
