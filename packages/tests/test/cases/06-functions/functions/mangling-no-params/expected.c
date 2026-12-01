#include "runtime.h"

void bar(void) {
    tsc_out_str("bar\n");
}

int main(void) {
    TSC_INIT();
    bar();
    return 0;
}
