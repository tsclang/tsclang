#include "runtime.h"

int main(void) {
    TSC_INIT();
    const bool flag = true;
    String label = {0};
    if (flag) { label = STR_LIT("yes"); }
    else if (!flag) { label = STR_LIT("no"); }
    else { label = STR_LIT("unreachable"); }
    printf("%s\n", label.data);
    return 0;
}
