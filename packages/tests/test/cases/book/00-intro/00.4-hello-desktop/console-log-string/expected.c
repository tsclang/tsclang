#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("Hello, World!\n");
    return 0;
}
