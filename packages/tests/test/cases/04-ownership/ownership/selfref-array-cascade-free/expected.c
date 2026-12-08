#include "runtime.h"

typedef struct Node Node;
typedef struct { Node *data; size_t length; size_t capacity; } Array_Node;
struct Node { String tag; Array_Node kids; };

#define tsc_array_free_Node(arr) do { Array_Node *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Node_free(&_a_->data[_i_]); if (_a_->capacity > 0) free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Node(arr, ...) do { Array_Node *_a_ = (arr); Node _v_ = (__VA_ARGS__); tsc_string_retain(_v_.tag); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Node*)realloc(_a_->data, _nc_ * sizeof(Node)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static void Node_free(Node *self) {
    if (!self) return;
    tsc_string_release(self->tag);
    tsc_array_free_Node(&self->kids);
}

void _tsc_main(void) {
    Node root = {0};
    { String _tsc_tmp = STR_LIT("root"); tsc_string_retain(_tsc_tmp); tsc_string_release(root.tag); root.tag = _tsc_tmp; }
    Node kid = {0};
    { String _tsc_tmp = STR_LIT("kid"); tsc_string_retain(_tsc_tmp); tsc_string_release(kid.tag); kid.tag = _tsc_tmp; }
    tsc_array_push_Node(&root.kids, kid);
    kid = (Node){0};
    Node grand = {0};
    { String _tsc_tmp = STR_LIT("grand"); tsc_string_retain(_tsc_tmp); tsc_string_release(grand.tag); grand.tag = _tsc_tmp; }
    tsc_array_push_Node(&root.kids.data[0].kids, grand);
    grand = (Node){0};
    tsc_out_string(root.kids.data[0].tag);
    tsc_out_ch('\n');
    tsc_out_string(root.kids.data[0].kids.data[0].tag);
    tsc_out_ch('\n');
    Node_free(&grand);
    Node_free(&kid);
    Node_free(&root);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
