#include "runtime.h"

typedef struct { int _dummy; } Worker;

static void Worker_doWork_inner(const Worker *self) {
    (void)self;
    tsc_out_str("work\n");
}

static void Worker_doWork(const Worker *self) {
    tsc_out_str("enter\n");
    Worker_doWork_inner(self);
    tsc_out_str("exit\n");
}

int main(void) {
    TSC_INIT();
    Worker w = {0};
    Worker_doWork(&w);
    return 0;
}
