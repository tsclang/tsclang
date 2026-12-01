#include "runtime.h"

void doSomething(void) {
    tsc_out_str("done\n");
}

int main(void) {
    TSC_INIT();
    doSomething();
    return 0;
}
