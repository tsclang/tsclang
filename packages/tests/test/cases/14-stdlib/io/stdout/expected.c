#include "runtime.h"
#include "std/io.h"

int main(void) {
    TSC_INIT();
    Writer writer = tsc_stdout();
    return 0;
}
