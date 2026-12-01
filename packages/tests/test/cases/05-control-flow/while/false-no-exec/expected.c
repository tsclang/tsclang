#include "runtime.h"

int main(void) {
    TSC_INIT();
    while (false) {
        tsc_out_str("never\n");
    }
    return 0;
}
