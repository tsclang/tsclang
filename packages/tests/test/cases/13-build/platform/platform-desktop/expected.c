#include "runtime.h"

void greet(void) {
    tsc_out_str("hello desktop\n");
}

int main(void) {
    TSC_INIT();
    greet();
    return 0;
}
