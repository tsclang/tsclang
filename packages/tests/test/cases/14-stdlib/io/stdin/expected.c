#include "runtime.h"
#include "std/io.h"

int main(void) {
    TSC_INIT();
    Reader reader = tsc_stdin();
    return 0;
}
