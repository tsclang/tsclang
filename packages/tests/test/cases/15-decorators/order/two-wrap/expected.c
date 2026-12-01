#include "runtime.h"

typedef struct { int _dummy; } Foo;

static void Foo_run_inner(const Foo *self) {
    (void)self;
    tsc_out_str("run\n");
}

static void Foo_run_B(const Foo *self) {
    tsc_out_str("B-before\n");
    Foo_run_inner(self);
    tsc_out_str("B-after\n");
}

static void Foo_run(const Foo *self) {
    tsc_out_str("A-before\n");
    Foo_run_B(self);
    tsc_out_str("A-after\n");
}

int main(void) {
    TSC_INIT();
    Foo f = {0};
    Foo_run(&f);
    return 0;
}
