def add(a, b):
    return a + b


def running_total(xs):
    total = 0
    for x in xs:
        total = add(total, x)
    return total
