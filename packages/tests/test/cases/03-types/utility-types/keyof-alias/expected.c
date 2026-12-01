#include "runtime.h"

typedef struct { String name; int32_t age; } User;
typedef enum { UserKey_name, UserKey_age } UserKey;
static const char *UserKey_values[] = { "name", "age" };

int main(void) {
    TSC_INIT();
    UserKey k = UserKey_name;
    tsc_out_str(UserKey_values[(int)k]);
    tsc_out_ch('\n');
    return 0;
}
